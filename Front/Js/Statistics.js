// â”€â”€ Global Chart defaults â”€â”€
Chart.defaults.font.family = "'Inter', sans-serif";
Chart.defaults.font.size = 11;
Chart.defaults.color = '#30456a';

const YEARS = [1974,1975,1976,1977,1978,1979,1980,1981,1982,1983,1984];

// Dashed grid lines like in captures
const GRID_DASHED = {
  color: 'rgba(130,120,200,0.25)',
  lineWidth: 1,
  drawBorder: false,
};
const GRID_SOLID = {
  color: 'rgba(150,171,222,0.2)',
  drawBorder: false,
};
const TICK = { font:{ size:10.5, weight:'500' }, color:'#30456a' };
const BASE_OPTS = {
  responsive: true,
  maintainAspectRatio: false,
  plugins: { legend:{ display:false }, tooltip:{ mode:'index', intersect:false } },
};

// â”€â”€ C1: Success Rate by Promotion â€“ stacked bars, green + red â”€â”€
const chart1 = new Chart(document.getElementById('c1'), {
  type: 'bar',
  data: {
    labels: YEARS,
    datasets: [
      {
        label: 'Success Rate (%)',
        data: [2,3,5,4,6,3,4,5,3,4,2],
        backgroundColor: '#10b981',
        borderRadius: 0,
        barPercentage: 0.65,
      },
      {
        label: 'Failure Rate (%)',
        data: [98,97,95,96,94,97,96,95,97,96,98],
        backgroundColor: '#ef4444',
        borderRadius: 0,
        barPercentage: 0.65,
      }
    ]
  },
  options: {
    responsive: true, maintainAspectRatio: false,
    plugins: {
      legend: {
        display: true, position: 'bottom',
        labels: {
          boxWidth: 12, padding: 12, font:{ size:11 },
          generateLabels(chart) {
            return chart.data.datasets.map((ds,i)=>({
              text: ds.label, fillStyle: ds.backgroundColor,
              strokeStyle: ds.backgroundColor, lineWidth:0, datasetIndex:i,
              fontColor: i===0 ? '#10b981' : '#ef4444',
            }));
          }
        }
      },
      tooltip: { mode:'index', intersect:false }
    },
    scales: {
      x: { grid:GRID_SOLID, ticks:TICK, border:{display:false} },
      y: { grid:GRID_SOLID, max:100, ticks:{ stepSize:25, ...TICK }, border:{display:false} }
    }
  }
});

// â”€â”€ C2: Average Grade Trend â€“ flat line ~11.5 â”€â”€
const chart2 = new Chart(document.getElementById('c2'), {
  type: 'line',
  data: {
    labels: YEARS,
    datasets: [{
      label: 'Avg Grade (/20)',
      data: [11.6,11.4,11.5,11.6,11.5,11.4,11.5,11.6,11.5,11.4,11.5],
      borderColor: '#4a7bff',
      backgroundColor: 'rgba(74,123,255,0.0)',
      tension: 0,
      pointRadius: 4,
      pointBackgroundColor: '#ffffff',
      pointBorderColor: '#4a7bff',
      pointBorderWidth: 1.5,
      borderWidth: 2,
    }]
  },
  options: {
    responsive: true, maintainAspectRatio: false,
    plugins: {
      legend: {
        display: true, position: 'bottom',
        labels: {
          boxWidth: 12, padding: 12, font:{ size:11 },
          usePointStyle: true, pointStyle: 'line',
          color: '#4a7bff',
        }
      }
    },
    scales: {
      x: { grid:GRID_SOLID, ticks:TICK, border:{display:false} },
      y: { grid:GRID_SOLID, min:0, max:20, ticks:{ stepSize:5, ...TICK }, border:{display:false} }
    }
  }
});

// â”€â”€ C3: Student Distribution â€“ purple bars, dashed top border â”€â”€
// Register plugin to draw dashed border
const dashedBorderPlugin = {
  id: 'dashedBorder',
  afterDraw(chart) {
    if (!chart.config._dashedBorder) return;
    const { ctx, chartArea:{ left, right, top } } = chart;
    ctx.save();
    ctx.setLineDash([6,4]);
    ctx.strokeStyle = 'rgba(200,100,200,0.55)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.rect(left, top, right-left, chart.chartArea.bottom - top);
    ctx.stroke();
    ctx.restore();
  }
};
Chart.register(dashedBorderPlugin);

const chart3 = new Chart(document.getElementById('c3'), {
  type: 'bar',
  data: {
    labels: YEARS,
    datasets:[{
      data:[920,865,910,935,905,915,950,908,960,895,933],
      backgroundColor:'#7c3aed',
      borderRadius:3,
      barPercentage:0.65,
    }]
  },
  options:{
    responsive:true, maintainAspectRatio:false,
    _dashedBorder: true,
    plugins:{ legend:{display:false} },
    scales:{
      x:{ grid:{ color:'rgba(130,120,200,0.2)', drawBorder:false, borderDash:[4,3] }, ticks:TICK, border:{display:false} },
      y:{ grid:{ color:'rgba(130,120,200,0.2)', drawBorder:false, borderDash:[4,3] }, min:0, max:1000, ticks:{ stepSize:250, ...TICK }, border:{display:false} }
    }
  }
});

// â”€â”€ C4: Gender Distribution â€“ pie, blue big + purple small slice â”€â”€
const chart4 = new Chart(document.getElementById('c4'), {
  type: 'pie',
  data: {
    labels: ['Male: 85.3%', 'Female: 14.7%'],
    datasets:[{
      data:[85.3, 14.7],
      backgroundColor:['#00BFFF','#ff2d9b'],
      borderWidth: 2,
      borderColor: '#ffffff',
      hoverOffset: 6,
    }]
  },
  options:{
    responsive:true, maintainAspectRatio:false,
    rotation: 0.04, // push the female slice further down-right
    plugins:{
      legend:{ display:false },
      tooltip:{ callbacks:{ label: ctx => ` ${ctx.label}` } }
    },
    layout: { padding: { left: 42, right: 42, top: 8, bottom: 8 } }
  },
  plugins:[{
    id:'pieLabels',
    afterDraw(chart){
      const {ctx} = chart;
      const meta = chart.getDatasetMeta(0);
      if(!meta || !meta.data.length) return;
      const ds = chart.data && chart.data.datasets && chart.data.datasets[0] ? chart.data.datasets[0] : null;
      const hasNoData = !!(ds && ds._noGenderData === true);
      if (hasNoData) {
        const arc = meta.data[0];
        if (!arc) return;
        ctx.save();
        ctx.font = '600 13px Inter';
        ctx.fillStyle = '#64748b';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('No gender data', arc.x, arc.y);
        ctx.restore();
        return;
      }
      const arc0 = meta.data[0];
      const cx = arc0.x, cy = arc0.y;
      const r = arc0.outerRadius;
      ctx.save();
      ctx.font = '600 12.5px Inter';
      ctx.textBaseline = 'middle';
      const maleLabel = chart.data.labels[0];
      const femaleLabel = chart.data.labels[1];
      // Male label (left)
      ctx.fillStyle = '#00BFFF';
      ctx.textAlign = 'right';
      ctx.fillText(maleLabel, cx - r - 26, cy - 10);
      // Female label (right)
      ctx.fillStyle = '#ff2d9b';
      ctx.textAlign = 'left';
      ctx.fillText(femaleLabel, cx + r + 22, cy + 10);
      ctx.restore();
    }
  }]
});

// â”€â”€ C5: Grade Distribution â€“ pink bars, dashed grid â”€â”€
const chart5 = new Chart(document.getElementById('c5'), {
  type: 'bar',
  data:{
    labels:['0-5','5-10','10-12','12-14','14-16','16-18','18-20'],
    datasets:[{
      data:[0,480,6760,2810,35,0,0],
      backgroundColor:'#e34298',
      borderRadius:4,
      barPercentage:0.68,
    }]
  },
  options:{
    responsive:true, maintainAspectRatio:false,
    _dashedBorder: true,
    plugins:{ legend:{display:false} },
    scales:{
      x:{ grid:{ color:'rgba(130,120,200,0.2)', borderDash:[4,3], drawBorder:false }, ticks:TICK, border:{display:false} },
      y:{ grid:{ color:'rgba(130,120,200,0.2)', borderDash:[4,3], drawBorder:false }, min:0, max:8000, ticks:{ stepSize:2000, ...TICK }, border:{display:false} }
    }
  }
});

// â”€â”€ C6: Top 10 Modules â€“ horizontal bar green, dashed border â”€â”€
const chart6 = new Chart(document.getElementById('c6'), {
  type: 'bar',
  data:{
    labels:['LNG201','INF201','INF401','MAT202','MAT102','MAT201','INF403','INF101','INF302','INF303'],
    datasets:[{
      data:[62.76,62.43,62.39,62.27,62.18,62.17,62.13,62.01,62.00,61.79],
      backgroundColor:'#1cb98a',
      borderRadius:3,
      barPercentage:0.72,
    }]
  },
  options:{
    indexAxis:'y',
    responsive:true, maintainAspectRatio:false,
    _dashedBorder: true,
    plugins:{ legend:{display:false} },
    scales:{
      x:{ grid:{ color:'rgba(130,120,200,0.2)', borderDash:[4,3], drawBorder:false }, min:0, max:80, ticks:{ stepSize:20, color:'#30456a', font:{ size:10.5, weight:'500' } }, border:{display:false} },
      y:{ grid:{ display:false }, ticks:{ color:'#1f355e', font:{ size:10.5, weight:'500' } }, border:{display:false} }
    }
  }
});

// â”€â”€ TABLE â”€â”€
const rows = [];
const tb = document.getElementById('tbody');
rows.forEach(r => tb.insertAdjacentHTML('beforeend',`
  <tr>
    <td><strong>${r[0]}</strong></td>
    <td class="tn">${r[1]}</td>
    <td class="tc"><span class="badge bg">${r[2]}</span></td>
    <td class="tc"><span class="badge br">${r[3]}</span></td>
    <td class="tc" style="font-weight:500">${r[4]}</td>
    <td class="tc" style="color:#364153;font-weight:400">${r[5]}</td>
  </tr>`));

const currentDateEl = document.getElementById('currentDate');
if (currentDateEl) {
  const now = new Date();
  currentDateEl.textContent = now.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

const promotionFilter = document.getElementById('promotionFilter');
const moduleFilter = document.getElementById('moduleFilter');
const kpiStudents = document.getElementById('kpiStudents');
const kpiSuccess = document.getElementById('kpiSuccess');
const kpiFailure = document.getElementById('kpiFailure');
const kpiAvg = document.getElementById('kpiAvg');
const kpiPromotions = document.getElementById('kpiPromotions');
const chartSuccess = chart1;
const chartAverage = chart2;
const chartStudents = chart3;
const chartGender = chart4;
const chartTopModules = chart6;

if (moduleFilter) {
  Array.from(moduleFilter.options).forEach(option => {
    if (!option.value) option.value = option.textContent.trim().slice(0, 3);
  });
}

const basePromotionData = {
  labels: [...YEARS],
  success: [...chartSuccess.data.datasets[0].data],
  failure: [...chartSuccess.data.datasets[1].data],
  average: [...chartAverage.data.datasets[0].data],
  students: [...chartStudents.data.datasets[0].data],
};
let baseGradeDistribution = [0, 0, 0, 0, 0, 0, 0];
let baseGenderDistribution = { male: 0, female: 0 };

let moduleData = rows.map(r => ({
  code: r[0],
  name: r[1],
  success: parseFloat(r[2]),
  failure: parseFloat(r[3]),
  avg: parseFloat(r[4]),
  avg80: parseFloat(r[5]),
  family: r[0].slice(0, 3),
}));

function formatPercent(value) {
  const rounded = Math.round(value * 100) / 100;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(2).replace(/0$/, '')}%`;
}

function formatGrade(value) {
  const rounded = Math.round(value * 100) / 100;
  return `${Number.isInteger(rounded * 10) ? rounded.toFixed(1) : rounded.toFixed(2).replace(/0$/, '')}/20`;
}

function formatCompact(value) {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded * 10) ? rounded.toFixed(1) : rounded.toFixed(2).replace(/0$/, '');
}

function applyGenderChartValues(male, female) {
  const m = Number(male || 0);
  const f = Number(female || 0);
  const total = m + f;
  const dataset = chartGender.data.datasets[0];
  if (!dataset) return;

  if (!(total > 0)) {
    chartGender.data.labels = ['No data', 'No data'];
    dataset.data = [1, 1];
    dataset.backgroundColor = ['#cbd5e1', '#e2e8f0'];
    dataset._noGenderData = true;
  } else {
    chartGender.data.labels = [`Male: ${m}%`, `Female: ${f}%`];
    dataset.data = [m, f];
    dataset.backgroundColor = ['#00BFFF', '#ff2d9b'];
    dataset._noGenderData = false;
  }
}

function renderRows(data) {
  tb.innerHTML = '';
  data.forEach(r => tb.insertAdjacentHTML('beforeend', `
    <tr>
      <td><strong>${r.code}</strong></td>
      <td class="tn">${r.name}</td>
      <td class="tc"><span class="badge bg">${formatPercent(r.success)}</span></td>
      <td class="tc"><span class="badge br">${formatPercent(r.failure)}</span></td>
      <td class="tc" style="font-weight:500">${formatGrade(r.avg)}</td>
      <td class="tc" style="color:#364153;font-weight:400">${formatCompact(r.avg80)}</td>
    </tr>`));
}

function getSelectedPromotionIndex() {
  const value = promotionFilter ? promotionFilter.value : 'all';
  if (value === 'all') return -1;
  return basePromotionData.labels.findIndex(item => String(item) === String(value));
}

function getSelectedModuleFamily() {
  const rawValue = moduleFilter ? moduleFilter.value : 'all';
  return rawValue === 'all' ? 'all' : rawValue.slice(0, 3);
}

function getSelectedPromotionKey() {
  const index = getSelectedPromotionIndex();
  return index >= 0 ? String(basePromotionData.labels[index]) : 'all';
}

function buildModuleViewData() {
  const family = getSelectedModuleFamily();
  return (family === 'all'
    ? [...moduleData]
    : moduleData.filter(item => item.family === family)
  ).map(item => ({ ...item }));
}

function buildGradeDistribution() {
  return baseGradeDistribution.slice();
}

function buildGenderDistribution() {
  return { ...baseGenderDistribution };
}

function updatePromotionCharts() {
  const value = promotionFilter ? promotionFilter.value : 'all';
  const isAll = value === 'all';
  const index = getSelectedPromotionIndex();
  if (!isAll && index < 0) return;
  const labels = isAll ? [...basePromotionData.labels] : [basePromotionData.labels[index]];

  chartSuccess.data.labels = labels;
  chartSuccess.data.datasets[0].data = isAll ? [...basePromotionData.success] : [basePromotionData.success[index]];
  chartSuccess.data.datasets[1].data = isAll ? [...basePromotionData.failure] : [basePromotionData.failure[index]];
  chartSuccess.update();

  chartAverage.data.labels = labels;
  chartAverage.data.datasets[0].data = isAll ? [...basePromotionData.average] : [basePromotionData.average[index]];
  chartAverage.update();

  chartStudents.data.labels = labels;
  chartStudents.data.datasets[0].data = isAll ? [...basePromotionData.students] : [basePromotionData.students[index]];
  chartStudents.update();

  const studentsValue = isAll
    ? basePromotionData.students.reduce((sum, item) => sum + item, 0)
    : Number(basePromotionData.students[index] || 0);

  if (kpiStudents) kpiStudents.textContent = studentsValue.toLocaleString('en-US');
  if (kpiPromotions) kpiPromotions.textContent = isAll ? String(basePromotionData.labels.length) : '1';

  chart5.data.datasets[0].data = buildGradeDistribution();
  chart5.update();

  const genderDistribution = buildGenderDistribution();
  applyGenderChartValues(genderDistribution.male, genderDistribution.female);
  chartGender.update();
}

function updateModuleViews() {
  const filtered = buildModuleViewData();
  const family = getSelectedModuleFamily();
  const promotionIndex = getSelectedPromotionIndex();

  renderRows(filtered);

  const topModules = [...filtered].sort((a, b) => b.success - a.success).slice(0, 10);
  chartTopModules.data.labels = topModules.map(item => item.code);
  chartTopModules.data.datasets[0].data = topModules.map(item => item.success);
  chartTopModules.update();

  const avgSuccess = family === 'all' && promotionIndex >= 0
    ? Number(basePromotionData.success[promotionIndex] || 0)
    : (filtered.length ? filtered.reduce((sum, item) => sum + item.success, 0) / filtered.length : 0);
  const avgFailure = family === 'all' && promotionIndex >= 0
    ? Number(basePromotionData.failure[promotionIndex] || 0)
    : (filtered.length ? filtered.reduce((sum, item) => sum + item.failure, 0) / filtered.length : 0);
  const avgGrade = family === 'all' && promotionIndex >= 0
    ? Number(basePromotionData.average[promotionIndex] || 0)
    : (filtered.length ? filtered.reduce((sum, item) => sum + item.avg, 0) / filtered.length : 0);

  if (kpiSuccess) kpiSuccess.textContent = formatPercent(avgSuccess);
  if (kpiFailure) kpiFailure.textContent = formatPercent(avgFailure);
  if (kpiAvg) kpiAvg.textContent = formatGrade(avgGrade);

  chart5.data.datasets[0].data = buildGradeDistribution();
  chart5.update();

  const genderDistribution = buildGenderDistribution();
  applyGenderChartValues(genderDistribution.male, genderDistribution.female);
  chartGender.update();
}

function applyDashboardFilters() {
  updatePromotionCharts();
  updateModuleViews();
}

function setStatisticsLoadError(message) {
  const statusEl = document.getElementById('kpiStudents');
  if (statusEl) statusEl.textContent = message;
}

function computeAvg80FromGrade(grade) {
  const value = (Number(grade) || 0) * 0.8;
  return Math.round(value * 100) / 100;
}

if (promotionFilter) promotionFilter.addEventListener('change', applyDashboardFilters);
if (moduleFilter) moduleFilter.addEventListener('change', applyDashboardFilters);
applyDashboardFilters();
setTimeout(function() {
  loadStatisticsOverviewFromBackend();
  loadStatisticsModulesFromBackend();
}, 0);

/* sidebar */
function setActive(el) {
  document.querySelectorAll('.nav-item').forEach(function(n) {
    n.classList.remove('active');
    var svg = n.querySelector('svg');
    if (svg) {
      if (svg.classList.contains('doc-svg')) { svg.setAttribute('fill','#266FA3'); svg.setAttribute('stroke','none'); }
      else { svg.setAttribute('stroke','#266FA3'); svg.setAttribute('fill','none'); }
    }
  });
  el.classList.add('active');
  var svg = el.querySelector('svg');
  if (svg) {
    if (svg.classList.contains('doc-svg')) { svg.setAttribute('fill','white'); svg.setAttribute('stroke','none'); }
    else { svg.setAttribute('stroke','white'); svg.setAttribute('fill','none'); }
  }
}


document.addEventListener('DOMContentLoaded', function() {
  var sidebar = document.getElementById('sidebar');
  var collapseBtn = document.getElementById('collapseBtn');
  if (collapseBtn && sidebar) {
    collapseBtn.addEventListener('click', function() {
      sidebar.classList.toggle('collapsed');
    });
  }
});

const sidebar = document.getElementById("sidebar");
const logo = document.querySelector(".sidebar-logo .esi svg");

if (sidebar && logo) {
  logo.addEventListener("click", () => {
    if (sidebar.classList.contains("collapsed")) {
      sidebar.classList.remove("collapsed");
    }
  });
}

function getApiBaseUrlStatistics() {
  try {
    return (localStorage.getItem('apiBaseUrl') || 'http://127.0.0.1:8000').replace(/\/$/, '');
  } catch (e) {
    return 'http://127.0.0.1:8000';
  }
}

async function loadStatisticsOverviewFromBackend() {
  try {
    const apiBase = getApiBaseUrlStatistics();
    const res = await fetch(`${apiBase}/statistics/overview`);
    if (!res.ok) throw new Error(`statistics overview failed: ${res.status}`);
    const payload = await res.json();

    const kpis = payload.kpis || {};
    const series = payload.series || {};
    const gradeDist = Array.isArray(payload.grade_distribution) ? payload.grade_distribution : null;
    const gender = payload.gender_distribution || null;

    if (Array.isArray(payload.years) && payload.years.length) {
      chartSuccess.data.labels = payload.years;
      chartAverage.data.labels = payload.years;
      chartStudents.data.labels = payload.years;
      basePromotionData.labels = payload.years.slice();
    }
    if (Array.isArray(series.success)) {
      chartSuccess.data.datasets[0].data = series.success;
      basePromotionData.success = series.success.slice();
    }
    if (Array.isArray(series.failure)) {
      chartSuccess.data.datasets[1].data = series.failure;
      basePromotionData.failure = series.failure.slice();
    }
    if (Array.isArray(series.average)) {
      chartAverage.data.datasets[0].data = series.average;
      basePromotionData.average = series.average.slice();
    }
    if (Array.isArray(series.students)) {
      chartStudents.data.datasets[0].data = series.students;
      basePromotionData.students = series.students.slice();
    }

    if (typeof kpis.total_students === 'number' && kpiStudents) kpiStudents.textContent = String(kpis.total_students);
    if (typeof kpis.success_rate === 'number' && kpiSuccess) kpiSuccess.textContent = formatPercent(kpis.success_rate);
    if (typeof kpis.failure_rate === 'number' && kpiFailure) kpiFailure.textContent = formatPercent(kpis.failure_rate);
    if (typeof kpis.avg_grade === 'number' && kpiAvg) kpiAvg.textContent = formatGrade(kpis.avg_grade);
    if (typeof kpis.promotions_count === 'number' && kpiPromotions) kpiPromotions.textContent = String(kpis.promotions_count);

    if (gradeDist) {
      chart5.data.datasets[0].data = gradeDist;
      baseGradeDistribution = gradeDist.slice();
    }
    if (gender && typeof gender.male === 'number' && typeof gender.female === 'number') {
      const maleCount = Number(gender.male_count || 0);
      const femaleCount = Number(gender.female_count || 0);
      if (maleCount + femaleCount > 0) {
        applyGenderChartValues(gender.male, gender.female);
        baseGenderDistribution = {
          male: Number(gender.male || 0),
          female: Number(gender.female || 0),
        };
      } else {
        applyGenderChartValues(0, 0);
        baseGenderDistribution = { male: 0, female: 0 };
      }
    }

    chartSuccess.update();
    chartAverage.update();
    chartStudents.update();
    chart5.update();
    chartGender.update();
    applyDashboardFilters();
  } catch (err) {
    console.error('Statistics backend integration failed:', err);
    setStatisticsLoadError('Backend error');
  }
}

async function loadStatisticsModulesFromBackend() {
  try {
    const apiBase = getApiBaseUrlStatistics();
    const res = await fetch(`${apiBase}/dashboard/overview`);
    if (!res.ok) throw new Error(`dashboard overview failed: ${res.status}`);
    const payload = await res.json();
    const modules = payload && payload.modules && Array.isArray(payload.modules.table)
      ? payload.modules.table
      : [];

    if (!modules.length) return;

    moduleData = modules.map(item => ({
      code: String(item.code || 'N/A'),
      name: String(item.name || 'N/A'),
      success: Number(item.success || 0),
      failure: Number(item.failure || 0),
      avg: Number(item.grade || 0),
      avg80: computeAvg80FromGrade(item.grade),
      family: String(item.code || 'N/A').slice(0, 3),
    }));

    const topModules = [...moduleData]
      .sort((a, b) => b.success - a.success)
      .slice(0, 10);
    chartTopModules.data.labels = topModules.map(item => item.code);
    chartTopModules.data.datasets[0].data = topModules.map(item => item.success);
    chartTopModules.update();

    updateModuleViews();
  } catch (err) {
    console.error('Statistics modules backend integration failed:', err);
  }
}


