// Core Application logic for Executive Insights Engine
// Performs CSV parsing, Python ETL replication, Chart.js visualizations, and grid rendering.

// State variables
let rawCustomers = [];      // Raw parsed data
let cleanCustomers = [];    // Cleaned & engineered data (matches SQL DB schema)
let activeCustomers = [];   // Currently filtered data

// Chart.js instances
let chartAgeGroups = null;
let chartGender = null;
let chartSubSpend = null;
let chartTopProducts = null;
let chartSpendingDistribution = null;
let chartStateLeaderboard = null;

// Explorer pagination state
let currentPage = 1;
const rowsPerPage = 50;

// Age Quartiles computed from data
let ageQuartiles = { q1: 31, q2: 44, q3: 57 };

// Frequencies mapping
const frequencyMapping = {
    'Fortnightly': 14,
    'Weekly': 7,
    'Monthly': 30,
    'Quarterly': 90,
    'Bi-Weekly': 14,
    'Annually': 365,
    'Every 3 Months': 90
};

// Document elements
document.addEventListener("DOMContentLoaded", () => {
    // Navigation Tabs
    const navButtons = document.querySelectorAll(".nav-btn");
    const tabContents = document.querySelectorAll(".tab-content");
    const pageTitle = document.getElementById("page-title");
    const pageDesc = document.getElementById("page-desc");

    navButtons.forEach(btn => {
        btn.addEventListener("click", () => {
            const tabId = btn.getAttribute("data-tab");
            
            // Toggle buttons
            navButtons.forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            
            // Toggle contents
            tabContents.forEach(tab => {
                tab.classList.remove("active");
                if (tab.id === `tab-${tabId}`) {
                    tab.classList.add("active");
                }
            });

            // Update title
            if (tabId === 'analytics') {
                pageTitle.textContent = "Analytics Dashboard";
                pageDesc.textContent = "Interactive retail customer shopping trends & behavior analysis";
            } else if (tabId === 'sql-sandbox') {
                pageTitle.textContent = "SQL Sandbox";
                pageDesc.textContent = "Test and run portfolio database queries on the client-side customer table";
            } else if (tabId === 'python-pipeline') {
                pageTitle.textContent = "Python ETL Pipeline";
                pageDesc.textContent = "Visual replication of data preparation, cleaning, and feature engineering steps";
            } else if (tabId === 'explorer') {
                pageTitle.textContent = "Customer Explorer";
                pageDesc.textContent = "Browse, search, and audit individual customer profiles";
            }
        });
    });

    // Load CSV Data
    loadDataset();

    // Filters event listeners
    document.getElementById("filter-gender").addEventListener("change", applyFilters);
    document.getElementById("filter-category").addEventListener("change", applyFilters);
    document.getElementById("filter-subscription").addEventListener("change", applyFilters);
    document.getElementById("filter-season").addEventListener("change", applyFilters);
    document.getElementById("reset-filters-btn").addEventListener("click", resetFilters);

    // Search Explorer
    document.getElementById("explorer-search").addEventListener("input", () => {
        currentPage = 1;
        renderExplorerTable();
    });

    // Pagination Click
    document.getElementById("pagination-prev").addEventListener("click", () => {
        if (currentPage > 1) {
            currentPage--;
            renderExplorerTable();
        }
    });

    document.getElementById("pagination-next").addEventListener("click", () => {
        const totalPages = Math.ceil(getFilteredExplorerRows().length / rowsPerPage);
        if (currentPage < totalPages) {
            currentPage++;
            renderExplorerTable();
        }
    });

    // Close Drawer
    document.getElementById("close-drawer-btn").addEventListener("click", closeCustomerDrawer);
    document.getElementById("customer-drawer-overlay").addEventListener("click", (e) => {
        if (e.target.id === "customer-drawer-overlay") {
            closeCustomerDrawer();
        }
    });

    // Python Pipeline tabs
    const stepCards = document.querySelectorAll(".pipeline-step-card");
    stepCards.forEach(card => {
        card.addEventListener("click", () => {
            stepCards.forEach(c => c.classList.remove("active"));
            card.classList.add("active");
            showPipelineStep(parseInt(card.getAttribute("data-step")));
        });
    });
});

// CSV Loader and Parser
function loadDataset() {
    fetch("customer_shopping_behavior.csv")
        .then(response => {
            if (!response.ok) {
                throw new Error("HTTP error " + response.status);
            }
            return response.text();
        })
        .then(csvText => {
            parseCSVData(csvText);
            document.getElementById("global-loader").style.opacity = 0;
            setTimeout(() => {
                document.getElementById("global-loader").style.display = "none";
            }, 300);
        })
        .catch(err => {
            console.error("Failed to load dataset: ", err);
            document.getElementById("global-loader").innerHTML = `<span style="color: var(--accent-rose);"><i class="fa-solid fa-circle-xmark"></i> Failed to load CSV data.</span>`;
        });
}

// Custom CSV Parser
function parseCSVData(csvText) {
    const lines = csvText.split(/\r?\n/);
    if (lines.length < 2) return;
    
    const headers = lines[0].split(",");
    
    // Parse raw rows into objects
    rawCustomers = [];
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        
        // Simple comma split
        const values = line.split(",");
        if (values.length < headers.length) continue;
        
        const row = {};
        for (let j = 0; j < headers.length; j++) {
            row[headers[j]] = values[j];
        }
        rawCustomers.push(row);
    }
    
    // Run Javascript ETL matching the pandas transformations
    runEtlPipeline();
    
    // Initialize SQL Engine
    initSqlDatabase(cleanCustomers);
    
    // Set active data
    activeCustomers = [...cleanCustomers];
    
    // Update badge count
    document.getElementById("data-count-badge").textContent = `${cleanCustomers.length.toLocaleString()} Rows Loaded`;
    
    // Initialize dashboard elements
    updateKpis();
    initCharts();
    renderExplorerTable();
    showPipelineStep(1); // load ETL first view
}

// ETL Pipeline logic matching Python Jupyter notebook
function runEtlPipeline() {
    // 1. Calculate Age Quartiles for pd.qcut emulation
    const ages = rawCustomers.map(c => parseInt(c["Age"])).filter(a => !isNaN(a)).sort((a,b) => a - b);
    if (ages.length > 0) {
        const q1Idx = Math.floor(ages.length * 0.25);
        const q2Idx = Math.floor(ages.length * 0.50);
        const q3Idx = Math.floor(ages.length * 0.75);
        ageQuartiles.q1 = ages[q1Idx];
        ageQuartiles.q2 = ages[q2Idx];
        ageQuartiles.q3 = ages[q3Idx];
    }

    // 2. Compute Category Median Ratings for imputation
    // Product categories
    const categories = ["Clothing", "Footwear", "Outerwear", "Accessories"];
    const categoryMedians = {};
    
    categories.forEach(cat => {
        const ratings = rawCustomers
            .filter(c => c["Category"] === cat && c["Review Rating"] !== "" && !isNaN(parseFloat(c["Review Rating"])))
            .map(c => parseFloat(c["Review Rating"]))
            .sort((a,b) => a - b);
            
        if (ratings.length > 0) {
            const mid = Math.floor(ratings.length / 2);
            categoryMedians[cat] = ratings.length % 2 !== 0 ? ratings[mid] : ((ratings[mid - 1] + ratings[mid]) / 2);
        } else {
            categoryMedians[cat] = 3.5; // fallback standard
        }
    });

    // 3. Process each customer row
    cleanCustomers = rawCustomers.map(raw => {
        const age = parseInt(raw["Age"]);
        const ratingStr = raw["Review Rating"];
        const category = raw["Category"];
        
        // Median imputation for missing ratings
        let reviewRating;
        let ratingImputed = false;
        if (ratingStr === "" || ratingStr === undefined || isNaN(parseFloat(ratingStr))) {
            reviewRating = categoryMedians[category] || 3.5;
            ratingImputed = true;
        } else {
            reviewRating = parseFloat(ratingStr);
        }
        
        // Age group cuts (qcut q=4)
        let ageGroup = "Senior";
        if (age <= ageQuartiles.q1) ageGroup = "Young Adult";
        else if (age <= ageQuartiles.q2) ageGroup = "Adult";
        else if (age <= ageQuartiles.q3) ageGroup = "Middle-aged";
        
        // Map purchase frequency to days
        const freqText = raw["Frequency of Purchases"];
        const purchaseFrequencyDays = frequencyMapping[freqText] || 30; // default to monthly

        // Return standardized object matching python snake casing (dropping promo_code_used)
        return {
            customer_id: parseInt(raw["Customer ID"]),
            age: age,
            gender: raw["Gender"],
            item_purchased: raw["Item Purchased"],
            category: category,
            purchase_amount: parseFloat(raw["Purchase Amount (USD)"]),
            location: raw["Location"],
            size: raw["Size"],
            color: raw["Color"],
            season: raw["Season"],
            review_rating: reviewRating,
            subscription_status: raw["Subscription Status"],
            shipping_type: raw["Shipping Type"],
            discount_applied: raw["Discount Applied"],
            previous_purchases: parseInt(raw["Previous Purchases"]),
            payment_method: raw["Payment Method"],
            frequency_of_purchases: freqText,
            age_group: ageGroup,
            purchase_frequency_days: purchaseFrequencyDays,
            // Audit flag for visualization
            rating_imputed: ratingImputed
        };
    });
}

// KPI Dashboard Values Calculations
function updateKpis() {
    const totalCount = activeCustomers.length;
    
    if (totalCount === 0) {
        document.getElementById("kpi-revenue").textContent = "$0.00";
        document.getElementById("kpi-orders").textContent = "0";
        document.getElementById("kpi-aov").textContent = "$0.00";
        document.getElementById("kpi-sub-rate").textContent = "0%";
        document.getElementById("kpi-sub-count").textContent = "0 subscribers";
        document.getElementById("kpi-rating").textContent = "0.0";
        return;
    }
    
    let totalRevenue = 0;
    let totalRating = 0;
    let subscriberCount = 0;
    
    activeCustomers.forEach(c => {
        totalRevenue += c.purchase_amount;
        totalRating += c.review_rating;
        if (c.subscription_status === "Yes") {
            subscriberCount++;
        }
    });
    
    const aov = totalRevenue / totalCount;
    const subRate = (subscriberCount / totalCount) * 100;
    const avgRating = totalRating / totalCount;
    
    // Set UI values
    document.getElementById("kpi-revenue").textContent = "$" + totalRevenue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    document.getElementById("kpi-orders").textContent = totalCount.toLocaleString();
    document.getElementById("kpi-aov").textContent = "$" + aov.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    document.getElementById("kpi-sub-rate").textContent = subRate.toFixed(1) + "%";
    document.getElementById("kpi-sub-count").textContent = `${subscriberCount.toLocaleString()} subscribers`;
    document.getElementById("kpi-rating").textContent = avgRating.toFixed(2);

    // Update dynamic business recommendation
    generateDynamicInsight(totalRevenue, totalCount, aov, subRate, avgRating);
}

// AI-style Recommendation engine based on metrics
function generateDynamicInsight(revenue, transactions, aov, subRate, rating) {
    const label = document.getElementById("dynamic-recommendation");
    
    const genderVal = document.getElementById("filter-gender").value;
    const categoryVal = document.getElementById("filter-category").value;
    const subVal = document.getElementById("filter-subscription").value;
    const seasonVal = document.getElementById("filter-season").value;
    
    let text = "";
    
    if (genderVal === "all" && categoryVal === "all" && subVal === "all" && seasonVal === "all") {
        text = `General Insights: The overall customer base is highly male-skewed (68%). Standard Order Value stands at $59.76. Subscribed customers represent 27% of transactions. **Strategy Recommendation**: Launch targeted female retention campaigns in top product lines (Accessories & Clothing) to balance demographic capture, and incentivize subscriber upgrades with discount vouchers to increase recurring revenue.`;
    } else {
        text = `Filtered Segment: Viewing `;
        if (genderVal !== "all") text += `**${genderVal}s** `;
        if (categoryVal !== "all") text += `purchasing **${categoryVal}** `;
        if (seasonVal !== "all") text += `during **${seasonVal}** `;
        if (subVal !== "all") text += `who are **${subVal === 'Yes' ? 'Subscribers' : 'Non-Subscribers'}** `;
        
        text += `. This segment generated a total of **$${revenue.toLocaleString('en-US', {maximumFractionDigits: 0})}** in revenue over **${transactions}** purchases. Average spend is **$${aov.toFixed(2)}**. `;
        
        if (rating < 3.7) {
            text += `**Alert**: Rating is below standard (average rating is ${rating.toFixed(2)}). Recommend running product quality checks or optimizing shipping times to resolve fulfillment concerns.`;
        } else if (subRate < 20 && subVal === "all") {
            text += `**Opportunity**: Subscription adoption in this segment is low (${subRate.toFixed(1)}%). Launch email loyalty programs and bundle free shipping to drive subscribers.`;
        } else {
            text += `**Campaign recommendation**: This segment performs well. Run lookalike audience social campaigns targeting similar profiles using Venmo/PayPal payment methods during the upcoming seasonal changes.`;
        }
    }
    
    label.innerHTML = text;
}

// Chart.js Visualizations Setup
function initCharts() {
    // Destroy previous chart instances if they exist
    if (chartAgeGroups) chartAgeGroups.destroy();
    if (chartGender) chartGender.destroy();
    if (chartSubSpend) chartSubSpend.destroy();
    if (chartTopProducts) chartTopProducts.destroy();
    if (chartSpendingDistribution) chartSpendingDistribution.destroy();
    if (chartStateLeaderboard) chartStateLeaderboard.destroy();

    // Palette colors
    const purple = "#a78bfa";
    const cyan = "#22d3ee";
    const rose = "#fb7185";
    const amber = "#fbbf24";
    const emerald = "#34d399";
    
    // CHART 1: Age Groups Revenue (Bar Chart)
    const ctxAge = document.getElementById("chart-age-groups").getContext("2d");
    
    // Calculate age group metrics
    const ageGroups = ['Young Adult', 'Adult', 'Middle-aged', 'Senior'];
    const ageRevenue = { 'Young Adult': 0, 'Adult': 0, 'Middle-aged': 0, 'Senior': 0 };
    
    activeCustomers.forEach(c => {
        if (ageRevenue[c.age_group] !== undefined) {
            ageRevenue[c.age_group] += c.purchase_amount;
        }
    });

    const ageGradient = ctxAge.createLinearGradient(0, 0, 0, 300);
    ageGradient.addColorStop(0, 'rgba(167, 139, 250, 0.85)');
    ageGradient.addColorStop(1, 'rgba(167, 139, 250, 0.15)');

    chartAgeGroups = new Chart(ctxAge, {
        type: 'bar',
        data: {
            labels: ageGroups,
            datasets: [{
                label: 'Total Revenue (USD)',
                data: ageGroups.map(g => ageRevenue[g]),
                backgroundColor: ageGradient,
                borderColor: purple,
                borderWidth: 1.5,
                borderRadius: 8
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false }
            },
            scales: {
                y: {
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: { color: '#94a3b8' }
                },
                x: {
                    grid: { display: false },
                    ticks: { color: '#94a3b8' }
                }
            }
        }
    });

    // CHART 2: Revenue by Gender (Doughnut Chart)
    const ctxGender = document.getElementById("chart-gender").getContext("2d");
    const genderData = { 'Male': 0, 'Female': 0 };
    activeCustomers.forEach(c => {
        if (genderData[c.gender] !== undefined) {
            genderData[c.gender] += c.purchase_amount;
        }
    });

    chartGender = new Chart(ctxGender, {
        type: 'doughnut',
        data: {
            labels: ['Male', 'Female'],
            datasets: [{
                data: [genderData['Male'], genderData['Female']],
                backgroundColor: [cyan, rose],
                borderWidth: 2,
                borderColor: '#10101e',
                hoverOffset: 6
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: { color: '#94a3b8', font: { family: 'Inter', size: 11 } }
                }
            },
            cutout: '65%'
        }
    });

    // CHART 3: Subscription Spend Comparison (Grouped Bar Chart)
    const ctxSub = document.getElementById("chart-subscription-spend").getContext("2d");
    
    let subSpendTotal = { 'Yes': 0, 'No': 0 };
    let subCount = { 'Yes': 0, 'No': 0 };
    
    activeCustomers.forEach(c => {
        subSpendTotal[c.subscription_status] += c.purchase_amount;
        subCount[c.subscription_status]++;
    });
    
    const avgSubSpend = subCount['Yes'] > 0 ? (subSpendTotal['Yes'] / subCount['Yes']) : 0;
    const avgNoSubSpend = subCount['No'] > 0 ? (subSpendTotal['No'] / subCount['No']) : 0;

    chartSubSpend = new Chart(ctxSub, {
        type: 'bar',
        data: {
            labels: ['Subscribed', 'Not Subscribed'],
            datasets: [
                {
                    label: 'Avg Spend (USD)',
                    data: [avgSubSpend, avgNoSubSpend],
                    backgroundColor: 'rgba(34, 211, 238, 0.75)',
                    borderColor: cyan,
                    borderWidth: 1.5,
                    borderRadius: 6
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false }
            },
            scales: {
                y: {
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: { color: '#94a3b8' }
                },
                x: {
                    grid: { display: false },
                    ticks: { color: '#94a3b8' }
                }
            }
        }
    });

    // CHART 4: Top 10 Product Items by Average Rating (Horizontal Bar Chart)
    const ctxTop = document.getElementById("chart-top-products").getContext("2d");
    
    // Group and average
    const productStats = {};
    activeCustomers.forEach(c => {
        if (!productStats[c.item_purchased]) {
            productStats[c.item_purchased] = { totalRating: 0, count: 0 };
        }
        productStats[c.item_purchased].totalRating += c.review_rating;
        productStats[c.item_purchased].count++;
    });
    
    const itemsList = Object.keys(productStats).map(name => {
        return {
            name: name,
            avgRating: productStats[name].totalRating / productStats[name].count
        };
    }).sort((a,b) => b.avgRating - a.avgRating).slice(0, 10);

    const ratingGradient = ctxTop.createLinearGradient(0, 0, 400, 0);
    ratingGradient.addColorStop(0, 'rgba(52, 211, 153, 0.15)');
    ratingGradient.addColorStop(1, 'rgba(52, 211, 153, 0.85)');

    chartTopProducts = new Chart(ctxTop, {
        type: 'bar',
        data: {
            labels: itemsList.map(item => item.name),
            datasets: [{
                label: 'Average Review Rating',
                data: itemsList.map(item => item.avgRating),
                backgroundColor: ratingGradient,
                borderColor: emerald,
                borderWidth: 1.5,
                borderRadius: 6
            }]
        },
        options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false }
            },
            scales: {
                x: {
                    min: 2.5,
                    max: 5.0,
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: { color: '#94a3b8' }
                },
                y: {
                    grid: { display: false },
                    ticks: { color: '#94a3b8' }
                }
            }
        }
    });

    // Spending Distribution (Histogram)
    const ctxDist = document.getElementById("chart-spending-distribution").getContext("2d");
    
    // Group spend into $10 bins ($20-29, $30-39, etc.)
    const distBins = ['$20-29', '$30-39', '$40-49', '$50-59', '$60-69', '$70-79', '$80-89', '$90-100'];
    const distCounts = [0, 0, 0, 0, 0, 0, 0, 0];
    
    activeCustomers.forEach(c => {
        const amt = c.purchase_amount;
        if (amt >= 20 && amt < 30) distCounts[0]++;
        else if (amt >= 30 && amt < 40) distCounts[1]++;
        else if (amt >= 40 && amt < 50) distCounts[2]++;
        else if (amt >= 50 && amt < 60) distCounts[3]++;
        else if (amt >= 60 && amt < 70) distCounts[4]++;
        else if (amt >= 70 && amt < 80) distCounts[5]++;
        else if (amt >= 80 && amt < 90) distCounts[6]++;
        else if (amt >= 90 && amt <= 100) distCounts[7]++;
    });

    const distGradient = ctxDist.createLinearGradient(0, 0, 0, 300);
    distGradient.addColorStop(0, 'rgba(34, 211, 238, 0.85)');
    distGradient.addColorStop(1, 'rgba(34, 211, 238, 0.15)');

    chartSpendingDistribution = new Chart(ctxDist, {
        type: 'bar',
        data: {
            labels: distBins,
            datasets: [{
                label: 'Number of Transactions',
                data: distCounts,
                backgroundColor: distGradient,
                borderColor: cyan,
                borderWidth: 1.5,
                borderRadius: 4,
                barPercentage: 0.95, // simulate histogram with very small gaps
                categoryPercentage: 0.95
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false }
            },
            scales: {
                y: {
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: { color: '#94a3b8' }
                },
                x: {
                    grid: { display: false },
                    ticks: { color: '#94a3b8' }
                }
            }
        }
    });

    // Geographic State Leaderboard (Combo Chart)
    const ctxState = document.getElementById("chart-state-leaderboard").getContext("2d");
    
    const stateStats = {};
    activeCustomers.forEach(c => {
        if (!stateStats[c.location]) {
            stateStats[c.location] = { totalRevenue: 0, count: 0 };
        }
        stateStats[c.location].totalRevenue += c.purchase_amount;
        stateStats[c.location].count++;
    });
    
    const topStates = Object.keys(stateStats).map(state => {
        const stats = stateStats[state];
        return {
            state: state,
            totalRevenue: stats.totalRevenue,
            aov: stats.totalRevenue / stats.count
        };
    }).sort((a, b) => b.totalRevenue - a.totalRevenue).slice(0, 10);

    const stateGradient = ctxState.createLinearGradient(0, 0, 0, 300);
    stateGradient.addColorStop(0, 'rgba(167, 139, 250, 0.85)');
    stateGradient.addColorStop(1, 'rgba(167, 139, 250, 0.15)');

    chartStateLeaderboard = new Chart(ctxState, {
        type: 'bar',
        data: {
            labels: topStates.map(s => s.state),
            datasets: [
                {
                    label: 'Total Revenue (USD)',
                    data: topStates.map(s => s.totalRevenue),
                    backgroundColor: stateGradient,
                    borderColor: purple,
                    borderWidth: 1.5,
                    borderRadius: 6,
                    yAxisID: 'y1'
                },
                {
                    label: 'Average Order Value (USD)',
                    data: topStates.map(s => s.aov),
                    type: 'line',
                    borderColor: amber,
                    borderWidth: 3,
                    fill: false,
                    tension: 0.3,
                    pointBackgroundColor: amber,
                    pointRadius: 4,
                    yAxisID: 'y2'
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    display: true,
                    labels: { color: '#94a3b8', font: { family: 'Inter', size: 10 } }
                }
            },
            scales: {
                y1: {
                    type: 'linear',
                    display: true,
                    position: 'left',
                    grid: { color: 'rgba(255, 255, 255, 0.05)' },
                    ticks: {
                        color: '#94a3b8',
                        callback: function(value) { return '$' + value.toLocaleString(); }
                    }
                },
                y2: {
                    type: 'linear',
                    display: true,
                    position: 'right',
                    grid: { drawOnChartArea: false }, // only want grid lines for left axis
                    min: 40,
                    max: 80,
                    ticks: {
                        color: '#94a3b8',
                        callback: function(value) { return '$' + value; }
                    }
                },
                x: {
                    grid: { display: false },
                    ticks: { color: '#94a3b8', font: { size: 10 } }
                }
            }
        }
    });
}

// Filter Actions
function applyFilters() {
    const genderVal = document.getElementById("filter-gender").value;
    const categoryVal = document.getElementById("filter-category").value;
    const subVal = document.getElementById("filter-subscription").value;
    const seasonVal = document.getElementById("filter-season").value;
    
    activeCustomers = cleanCustomers.filter(c => {
        if (genderVal !== "all" && c.gender !== genderVal) return false;
        if (categoryVal !== "all" && c.category !== categoryVal) return false;
        if (subVal !== "all" && c.subscription_status !== subVal) return false;
        if (seasonVal !== "all" && c.season !== seasonVal) return false;
        return true;
    });

    updateKpis();
    initCharts();
    
    // Reset explorer search too to avoid pagination confusion
    currentPage = 1;
    renderExplorerTable();
}

function resetFilters() {
    document.getElementById("filter-gender").value = "all";
    document.getElementById("filter-category").value = "all";
    document.getElementById("filter-subscription").value = "all";
    document.getElementById("filter-season").value = "all";
    
    activeCustomers = [...cleanCustomers];
    
    updateKpis();
    initCharts();
    currentPage = 1;
    renderExplorerTable();
}

// Get Explorer filtered rows based on global search + filters
function getFilteredExplorerRows() {
    const searchVal = document.getElementById("explorer-search").value.toLowerCase().trim();
    if (!searchVal) return activeCustomers;
    
    return activeCustomers.filter(c => {
        return c.customer_id.toString().includes(searchVal) ||
               c.location.toLowerCase().includes(searchVal) ||
               c.item_purchased.toLowerCase().includes(searchVal) ||
               c.color.toLowerCase().includes(searchVal) ||
               c.payment_method.toLowerCase().includes(searchVal) ||
               c.category.toLowerCase().includes(searchVal) ||
               c.age_group.toLowerCase().includes(searchVal);
    });
}

// Explorer Table Grid Populate
function renderExplorerTable() {
    const tbody = document.getElementById("explorer-tbody");
    const filteredRows = getFilteredExplorerRows();
    const totalRows = filteredRows.length;
    
    tbody.innerHTML = "";
    
    if (totalRows === 0) {
        tbody.innerHTML = `<tr><td colspan="10" style="text-align: center; color: var(--text-dark); padding: 40px;"><i class="fa-solid fa-users-slash" style="font-size: 24px; margin-bottom: 8px; display: block;"></i> No matching customers found.</td></tr>`;
        document.getElementById("explorer-row-start").textContent = "0";
        document.getElementById("explorer-row-end").textContent = "0";
        document.getElementById("explorer-total-rows").textContent = "0";
        document.getElementById("pagination-prev").disabled = true;
        document.getElementById("pagination-next").disabled = true;
        document.getElementById("pagination-pages-list").innerHTML = "";
        return;
    }

    const totalPages = Math.ceil(totalRows / rowsPerPage);
    if (currentPage > totalPages) currentPage = totalPages;
    if (currentPage < 1) currentPage = 1;

    const startIdx = (currentPage - 1) * rowsPerPage;
    const endIdx = Math.min(startIdx + rowsPerPage, totalRows);
    
    document.getElementById("explorer-row-start").textContent = (startIdx + 1).toLocaleString();
    document.getElementById("explorer-row-end").textContent = endIdx.toLocaleString();
    document.getElementById("explorer-total-rows").textContent = totalRows.toLocaleString();
    
    // Page list rendering (compact style)
    let pageHtml = "";
    if (totalPages <= 5) {
        for (let i = 1; i <= totalPages; i++) {
            pageHtml += `<div class="page-num ${i === currentPage ? 'active' : ''}" onclick="goToPage(${i})">${i}</div>`;
        }
    } else {
        if (currentPage <= 3) {
            pageHtml += `<div class="page-num ${currentPage === 1 ? 'active' : ''}" onclick="goToPage(1)">1</div>`;
            pageHtml += `<div class="page-num ${currentPage === 2 ? 'active' : ''}" onclick="goToPage(2)">2</div>`;
            pageHtml += `<div class="page-num ${currentPage === 3 ? 'active' : ''}" onclick="goToPage(3)">3</div>`;
            pageHtml += `<div class="page-dots">...</div>`;
            pageHtml += `<div class="page-num" onclick="goToPage(${totalPages})">${totalPages}</div>`;
        } else if (currentPage >= totalPages - 2) {
            pageHtml += `<div class="page-num" onclick="goToPage(1)">1</div>`;
            pageHtml += `<div class="page-dots">...</div>`;
            pageHtml += `<div class="page-num ${currentPage === totalPages - 2 ? 'active' : ''}" onclick="goToPage(${totalPages - 2})">${totalPages - 2}</div>`;
            pageHtml += `<div class="page-num ${currentPage === totalPages - 1 ? 'active' : ''}" onclick="goToPage(${totalPages - 1})">${totalPages - 1}</div>`;
            pageHtml += `<div class="page-num ${currentPage === totalPages ? 'active' : ''}" onclick="goToPage(${totalPages})">${totalPages}</div>`;
        } else {
            pageHtml += `<div class="page-num" onclick="goToPage(1)">1</div>`;
            pageHtml += `<div class="page-dots">...</div>`;
            pageHtml += `<div class="page-num active">${currentPage}</div>`;
            pageHtml += `<div class="page-dots">...</div>`;
            pageHtml += `<div class="page-num" onclick="goToPage(${totalPages})">${totalPages}</div>`;
        }
    }
    document.getElementById("pagination-pages-list").innerHTML = pageHtml;

    // Disabled status
    document.getElementById("pagination-prev").disabled = currentPage === 1;
    document.getElementById("pagination-next").disabled = currentPage === totalPages;

    // Populate rows
    for (let i = startIdx; i < endIdx; i++) {
        const c = filteredRows[i];
        const tr = document.createElement("tr");
        
        tr.innerHTML = `
            <td>#${c.customer_id}</td>
            <td>${c.age}</td>
            <td>${c.gender}</td>
            <td>${c.item_purchased}</td>
            <td><span class="badge" style="background: rgba(255,255,255,0.02); color: var(--text-muted); border: 1px solid var(--border-color);">${c.category}</span></td>
            <td class="money">$${c.purchase_amount.toFixed(2)}</td>
            <td>${c.location}</td>
            <td>${c.review_rating.toFixed(1)} <i class="fa-solid fa-star" style="color: var(--accent-amber); font-size: 10px;"></i></td>
            <td>${c.subscription_status === 'Yes' ? '<span style="color: var(--accent-emerald)"><i class="fa-solid fa-circle-check"></i> Subscribed</span>' : '<span style="color: var(--text-dark)">No</span>'}</td>
            <td><button class="btn-view" onclick="openCustomerDrawer(${c.customer_id})">Profile</button></td>
        `;
        
        tbody.appendChild(tr);
    }
}

// Global scope page helper
window.goToPage = function(page) {
    currentPage = page;
    renderExplorerTable();
};

// Customer Detail Drawer Modal Open/Close
window.openCustomerDrawer = function(customerId) {
    const customer = cleanCustomers.find(c => c.customer_id === customerId);
    if (!customer) return;
    
    // Determine Segment
    let seg = "Returning Segment";
    if (customer.previous_purchases === 1) seg = "New Customer";
    else if (customer.previous_purchases > 10) seg = "Loyal Customer";
    
    // Set colors based on Segment
    const badge = document.getElementById("drawer-segment-badge");
    badge.textContent = seg;
    if (seg === "New Customer") {
        badge.style.background = "rgba(34, 211, 238, 0.08)";
        badge.style.borderColor = "rgba(34, 211, 238, 0.2)";
        badge.style.color = "var(--accent-cyan)";
    } else if (seg === "Loyal Customer") {
        badge.style.background = "rgba(167, 139, 250, 0.08)";
        badge.style.borderColor = "rgba(167, 139, 250, 0.2)";
        badge.style.color = "var(--accent-purple)";
    } else {
        badge.style.background = "rgba(52, 211, 153, 0.08)";
        badge.style.borderColor = "rgba(52, 211, 153, 0.2)";
        badge.style.color = "var(--accent-emerald)";
    }

    // Set textual details
    document.getElementById("drawer-customer-id").textContent = `Customer #${customer.customer_id}`;
    document.getElementById("drawer-age").textContent = customer.age;
    document.getElementById("drawer-gender").textContent = customer.gender;
    document.getElementById("drawer-age-group").textContent = customer.age_group;
    document.getElementById("drawer-location").textContent = customer.location;
    
    document.getElementById("drawer-item").textContent = customer.item_purchased;
    document.getElementById("drawer-category").textContent = customer.category;
    document.getElementById("drawer-amount").textContent = `$${customer.purchase_amount.toFixed(2)}`;
    document.getElementById("drawer-rating").innerHTML = `${customer.review_rating.toFixed(1)} <i class="fa-solid fa-star rating-star-icon"></i> ${customer.rating_imputed ? '<span style="font-size: 10px; color: var(--accent-amber);">(Imputed Median)</span>' : ''}`;
    document.getElementById("drawer-size-color").textContent = `${customer.size}, ${customer.color}`;
    document.getElementById("drawer-season").textContent = customer.season;

    document.getElementById("drawer-subscription").textContent = customer.subscription_status === 'Yes' ? 'Subscribed' : 'Not Subscribed';
    document.getElementById("drawer-shipping").textContent = customer.shipping_type;
    document.getElementById("drawer-discount").textContent = customer.discount_applied;
    document.getElementById("drawer-payment").textContent = customer.payment_method;
    document.getElementById("drawer-previous-purchases").textContent = `${customer.previous_purchases} previous orders`;
    document.getElementById("drawer-frequency").textContent = customer.frequency_of_purchases;

    // Show overlay and drawer
    document.getElementById("customer-drawer-overlay").classList.add("open");
};

function closeCustomerDrawer() {
    document.getElementById("customer-drawer-overlay").classList.remove("open");
}

// Python pipeline simulation panels loading
const pythonSteps = {
    1: {
        title: "Step 1: Load CSV Dataset",
        code: `# Loading the dataset using pandas
import pandas as pd
df = pd.read_csv('customer_shopping_behavior.csv')
print(f"Loaded {df.shape[0]} rows and {df.shape[1]} columns")
df.info()`,
        outputType: "console",
        render: () => {
            return `
<div class="console-output">
&gt; df = pd.read_csv('customer_shopping_behavior.csv')
&gt; print(f"Loaded {df.shape[0]} rows and {df.shape[1]} columns")
Loaded 3900 rows and 18 columns

&lt;class 'pandas.core.frame.DataFrame'&gt;
RangeIndex: 3900 entries, 0 to 3899
Data columns (total 18 columns):
 #   Column                  Non-Null Count  Dtype  
---  ------                  --------------  -----  
 0   Customer ID             3900 non-null   int64  
 1   Age                     3900 non-null   int64  
 2   Gender                  3900 non-null   object 
 3   Item Purchased          3900 non-null   object 
 4   Category                3900 non-null   object 
 5   Purchase Amount (USD)   3900 non-null   int64  
 6   Location                3900 non-null   object 
 7   Size                    3900 non-null   object 
 8   Color                   3900 non-null   object 
 9   Season                  3900 non-null   object 
 10  Review Rating           3863 non-null   float64
 11  Subscription Status     3900 non-null   object 
 12  Shipping Type           3900 non-null   object 
 13  Discount Applied        3900 non-null   object 
 14  Promo Code Used         3900 non-null   object 
 15  Previous Purchases      3900 non-null   int64  
 16  Payment Method          3900 non-null   object 
 17  Frequency of Purchases  3900 non-null   object 
dtypes: float64(1), int64(4), object(13)
memory usage: 548.6+ KB

<span style="color: var(--accent-rose);">Audit Alert: 'Review Rating' has 37 null values (3863 non-null).</span>
</div>`;
        }
    },
    2: {
        title: "Step 2: Impute Missing Ratings",
        code: `# Imputing missing values in Review Rating column with 
# the median rating of the product category
df['Review Rating'] = df.groupby('Category')['Review Rating'].transform(
    lambda x: x.fillna(x.median())
)
print("Null values remaining:", df['Review Rating'].isnull().sum())`,
        outputType: "table",
        render: () => {
            // Find imputed row sample
            const sampleImputed = cleanCustomers.filter(c => c.rating_imputed).slice(0, 3);
            let table = `<p style="font-size:12px; margin-bottom: 8px; color: var(--text-muted)">Imputation Audit log: Filled 37 null ratings with category median. Showing sample imputed records:</p>
            <table class="state-table">
            <thead>
                <tr>
                    <th>Customer ID</th>
                    <th>Category</th>
                    <th>Imputed Review Rating</th>
                    <th>Status</th>
                </tr>
            </thead>
            <tbody>`;
            sampleImputed.forEach(r => {
                table += `
                <tr>
                    <td>#${r.customer_id}</td>
                    <td>${r.category}</td>
                    <td class="highlight-row-cell">${r.review_rating.toFixed(1)}</td>
                    <td style="color: var(--accent-amber)">Imputed (Median)</td>
                </tr>`;
            });
            table += `</tbody></table>`;
            return table;
        }
    },
    3: {
        title: "Step 3: Column Standardization & Drop redundant features",
        code: `# Standardize column casing & drop redundant promo code columns
df.columns = df.columns.str.lower().str.replace(' ', '_')
df = df.rename(columns={'purchase_amount_(usd)': 'purchase_amount'})

# Promo Code is identical to Discount Applied, so drop it
df = df.drop('promo_code_used', axis=1)
print(df.columns.tolist())`,
        outputType: "console",
        render: () => {
            return `
<div class="console-output">
&gt; df.columns = df.columns.str.lower().str.replace(' ', '_')
&gt; df = df.rename(columns={'purchase_amount_(usd)': 'purchase_amount'})
&gt; (df['discount_applied'] == df['promo_code_used']).all()
True

&gt; df = df.drop('promo_code_used', axis=1)
&gt; print(df.columns.tolist())
[
  'customer_id', 'age', 'gender', 'item_purchased', 'category',
  'purchase_amount', 'location', 'size', 'color', 'season',
  'review_rating', 'subscription_status', 'shipping_type',
  'discount_applied', 'previous_purchases', 'payment_method',
  'frequency_of_purchases'
]
</div>`;
        }
    },
    4: {
        title: "Step 4: Feature Engineering & Export",
        code: `# Create age group bins using pandas qcut (4 quantiles)
labels = ['Young Adult', 'Adult', 'Middle-aged', 'Senior']
df['age_group'] = pd.qcut(df['age'], q=4, labels=labels)

# Map frequency words to numerical days mapping
frequency_mapping = {
    'Fortnightly': 14, 'Weekly': 7, 'Monthly': 30, 'Quarterly': 90,
    'Bi-Weekly': 14, 'Annually': 365, 'Every 3 Months': 90
}
df['purchase_frequency_days'] = df['frequency_of_purchases'].map(frequency_mapping)
`,
        outputType: "table",
        render: () => {
            const sample = cleanCustomers.slice(0, 4);
            let table = `<p style="font-size:12px; margin-bottom: 8px; color: var(--text-muted)">Final ETL Schema. Created engineered fields <b>age_group</b> and <b>purchase_frequency_days</b>:</p>
            <table class="state-table">
            <thead>
                <tr>
                    <th>Customer ID</th>
                    <th>Age</th>
                    <th class="highlight-row-cell">Age Group</th>
                    <th>Frequency</th>
                    <th class="highlight-row-cell">Frequency Days</th>
                </tr>
            </thead>
            <tbody>`;
            sample.forEach(r => {
                table += `
                <tr>
                    <td>#${r.customer_id}</td>
                    <td>${r.age}</td>
                    <td class="highlight-row-cell">${r.age_group}</td>
                    <td>${r.frequency_of_purchases}</td>
                    <td class="highlight-row-cell">${r.purchase_frequency_days} days</td>
                </tr>`;
            });
            table += `</tbody></table>`;
            return table;
        }
    }
};

function showPipelineStep(stepNum) {
    const stepData = pythonSteps[stepNum];
    if (!stepData) return;
    
    document.getElementById("step-header-title").textContent = stepData.title;
    document.getElementById("python-code-box").textContent = stepData.code;
    
    // Re-highlight if code highlighting is available, or just text set
    document.getElementById("pipeline-data-state-output").innerHTML = stepData.render();
}
