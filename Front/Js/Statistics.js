// ── Global Chart defaults ──
Chart.defaults.font.family = "'Inter', sans-serif";
Chart.defaults.font.size = 11;
Chart.defaults.color = '#30456a';

const YEARS = [];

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

// ── C1: Success Rate by Promotion – stacked bars, green + red ──
const chart1 = new Chart(document.getElementById('c1'), {
  type: 'bar',
  data: {
    labels: YEARS,
    datasets: [
      {
        label: 'Success Rate (%)',
        data: [],
        backgroundColor: '#10b981',
        borderRadius: 0,
        barPercentage: 0.65,
      },
      {
        label: 'Failure Rate (%)',
        data: [],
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

// ── C2: Average Grade Trend – flat line ~11.5 ──
const chart2 = new Chart(document.getElementById('c2'), {
  type: 'line',
  data: {
    labels: YEARS,
    datasets: [{
      label: 'Avg Grade (/20)',
      data: [],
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

// ── C3: Student Distribution – purple bars, dashed top border ──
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
      data:[],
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

// ── C4: Gender Distribution – pie, blue big + purple small slice ──
const chart4 = new Chart(document.getElementById('c4'), {
  type: 'pie',
  data: {
    labels: ['No data', 'No data'],
    datasets:[{
      data:[1, 1],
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
      }
      // Intentionally hide side labels (Male/Female percentages) around pie chart.
      return;
    }
  }]
});

// ── C5: Grade Distribution – pink bars, dashed grid ──
const chart5 = new Chart(document.getElementById('c5'), {
  type: 'bar',
  data:{
    labels:['0-5','5-10','10-12','12-14','14-16','16-18','18-20'],
    datasets:[{
      data:[0,0,0,0,0,0,0],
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

// ── C6: Top 10 Modules – horizontal bar green, dashed border ──
const chart6 = new Chart(document.getElementById('c6'), {
  type: 'bar',
  data:{
    labels:[],
    datasets:[{
      data:[],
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

// ── TABLE ──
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

function syncSidebarActiveByPath() {
  var current = (window.location.pathname.split('/').pop() || 'Dashboard.html').toLowerCase();
  document.querySelectorAll('.nav-item').forEach(function(item) {
    item.classList.remove('active');
    var link = item.closest('a[href]');
    var href = String(link ? link.getAttribute('href') : '').toLowerCase();
    href = href.split('?')[0].replace(/^\.\//, '').replace(/^\.\.\//, '');
    if (href && (current === href || current.indexOf(href) !== -1)) {
      item.classList.add('active');
    }
  });
}


document.addEventListener('DOMContentLoaded', function() {
  syncSidebarActiveByPath();
  var sidebar = document.getElementById('sidebar');
  var collapseBtn = document.getElementById('collapseBtn');
  var logoRow = sidebar ? sidebar.querySelector('.sidebar-logo') : null;
  if (collapseBtn && sidebar) {
    collapseBtn.addEventListener('click', function(event) {
      event.preventDefault();
      event.stopPropagation();
      sidebar.classList.toggle('collapsed');
    });
  }
  if (logoRow && sidebar) {
    logoRow.style.cursor = 'pointer';
    logoRow.addEventListener('click', function(event) {
      if (collapseBtn && (event.target === collapseBtn || collapseBtn.contains(event.target))) {
        return;
      }
      if (sidebar.classList.contains('collapsed')) {
        sidebar.classList.remove('collapsed');
      }
    });
  }
});

function getApiBaseUrlStatistics() {
  try {
    return (localStorage.getItem('apiBaseUrl') || 'http://127.0.0.1:8000').replace(/\/$/, '');
  } catch (e) {
    return 'http://127.0.0.1:8000';
  }
}

function getApiBaseCandidatesStatistics() {
  const candidates = [];
  const pushUnique = (url) => {
    if (!url) return;
    const clean = String(url).replace(/\/$/, '');
    if (!clean) return;
    if (!candidates.includes(clean)) candidates.push(clean);
  };

  try {
    pushUnique(localStorage.getItem('apiBaseUrl'));
  } catch (_err) {
    // ignore storage access errors
  }

  if (window.location && /^https?:/i.test(window.location.protocol || '')) {
    pushUnique(window.location.origin);
  }
  pushUnique('http://127.0.0.1:8000');
  pushUnique('http://localhost:8000');
  return candidates;
}

async function fetchBackendJsonStatistics(path, options) {
  const candidates = getApiBaseCandidatesStatistics();
  let lastError = null;
  for (let i = 0; i < candidates.length; i += 1) {
    const base = candidates[i];
    try {
      const response = await fetch(`${base}${path}`, options || {});
      if (!response.ok) {
        lastError = new Error(`${path} failed on ${base} (${response.status})`);
        continue;
      }
      const payload = await response.json();
      if (base !== getApiBaseUrlStatistics()) {
        try {
          localStorage.setItem('apiBaseUrl', base);
        } catch (_err) {
          // ignore storage errors
        }
      }
      return payload;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('Backend unreachable');
}

async function loadStatisticsOverviewFromBackend() {
  try {
    const payload = await fetchBackendJsonStatistics('/statistics/overview');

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
    const payload = await fetchBackendJsonStatistics('/dashboard/overview');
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


