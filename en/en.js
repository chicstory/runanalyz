(function () {
    'use strict';

    const KM_PER_MILE = 1.609344;
    let currentUnit = localStorage.getItem('ra_en_unit') || (navigator.language === 'en-US' ? 'mi' : 'km');
    let auto7DayEvents = [];
    let customPlannerEvents = [];
    let mpTargetTotalSec = 14399;
    let mpActiveStrategy = 'negative';

    // ==========================================
    // Formatting & Math Helpers
    // ==========================================
    function fmtPaceFromKmSec(secPerKm, unit = currentUnit) {
        const sec = unit === 'mi' ? secPerKm * KM_PER_MILE : secPerKm;
        const m = Math.floor(sec / 60);
        const s = Math.round(sec % 60);
        if (s === 60) return `${m + 1}'00"`;
        return `${m}'${s < 10 ? '0' : ''}${s}"`;
    }

    function fmtPaceColon(secPerKm, unit = currentUnit) {
        const sec = unit === 'mi' ? secPerKm * KM_PER_MILE : secPerKm;
        const m = Math.floor(sec / 60);
        const s = Math.round(sec % 60);
        if (s === 60) return `${m + 1}:00`;
        return `${m}:${s < 10 ? '0' : ''}${s}`;
    }

    function fmtDist(km, unit = currentUnit) {
        if (unit === 'mi') {
            return `${(km / KM_PER_MILE).toFixed(1)} mi`;
        }
        return `${Number.isInteger(km) ? km : km.toFixed(1)} km`;
    }

    function fmtDuration(totalSec) {
        const sec = Math.max(0, Math.round(totalSec));
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        const s = sec % 60;
        if (h > 0) return `${h}h ${m < 10 ? '0' : ''}${m}m ${s < 10 ? '0' : ''}${s}s`;
        return `${m}m ${s < 10 ? '0' : ''}${s}s`;
    }

    function fmtHMS(totalSec) {
        const sec = Math.max(0, Math.round(totalSec));
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        const s = sec % 60;
        return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }

    function estimateVDOT(distKm, timeSec) {
        const tMin = timeSec / 60;
        if (tMin <= 0 || distKm <= 0) return 40;
        const v = (distKm * 1000) / tMin;
        const pctMax = 0.8 + 0.1894393 * Math.exp(-0.012778 * tMin) + 0.2989558 * Math.exp(-0.1932605 * tMin);
        const vo2 = -4.60 + 0.182258 * v + 0.000104 * v * v;
        return Math.max(20, Math.min(85, vo2 / pctMax));
    }

    function getVdotSummary(vdot) {
        if (vdot >= 60) return 'Elite / Sub-2:40 Marathon Fitness';
        if (vdot >= 52) return 'Sub-3:00 Marathon Fitness';
        if (vdot >= 45) return 'Sub-3:30 Marathon Fitness';
        if (vdot >= 40) return 'Sub-4:00 Marathon Fitness';
        if (vdot >= 34) return 'Intermediate / 10K Finisher';
        return 'Beginner / Base Building';
    }

    function calculateAgeGrade(distKm, timeSec, age) {
        // Approximate world-record baseline seconds for 5K, 10K, Half, Full
        const wrMap = { 5: 755, 10: 1571, 21.0975: 3451, 42.195: 7235 };
        const wrSec = wrMap[distKm] || (755 * Math.pow(distKm / 5, 1.06));
        const ageFactor = age > 30 ? 1 + (age - 30) * 0.0075 : 1;
        const rawScore = (wrSec * ageFactor / Math.max(1, timeSec)) * 100;
        const score = Math.min(99.5, Math.max(25, rawScore));
        const topPct = Math.max(1, Math.min(90, Math.round(100 - (score - 30) * 1.4)));
        return { score: score.toFixed(1), topPct };
    }

    // ==========================================
    // Unit & Navigation Switchers
    // ==========================================
    function applyUnitLabels() {
        document.querySelectorAll('.unit-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.unit === currentUnit);
        });
        document.querySelectorAll('.unit-speed-label').forEach(el => {
            el.textContent = currentUnit === 'mi' ? 'mph' : 'km/h';
        });
        document.querySelectorAll('.unit-pace-label').forEach(el => {
            el.textContent = currentUnit === 'mi' ? 'min/mi' : 'min/km';
        });
        const riegelCol = document.getElementById('riegel-pace-col');
        if (riegelCol) riegelCol.textContent = `Avg Pace (${currentUnit === 'mi' ? '/mi' : '/km'})`;
    }

    function setUnit(unit) {
        if (unit !== 'mi' && unit !== 'km') return;
        const prevUnit = currentUnit;
        currentUnit = unit;
        localStorage.setItem('ra_en_unit', unit);
        applyUnitLabels();

        // Convert treadmill speed input cleanly if unit changed
        const speedEl = document.getElementById('treadmill-speed-input');
        if (speedEl && prevUnit !== unit) {
            const val = parseFloat(speedEl.value) || 6.2;
            const kph = prevUnit === 'mi' ? val * KM_PER_MILE : val;
            speedEl.value = (unit === 'mi' ? kph / KM_PER_MILE : kph).toFixed(1);
        }

        calculatePaceDiagnostics();
        renderTreadmillPresets();
        syncTreadmillFromSpeed();
        calculateMarathonStrategy();
        generateCustomPlan();
    }

    function switchMainView(viewName) {
        document.querySelectorAll('.segment-btn').forEach(b => b.classList.toggle('active', b.dataset.view === viewName));
        document.querySelectorAll('.main-view').forEach(v => {
            const active = v.id === `view-${viewName}`;
            v.style.display = active ? 'block' : 'none';
            v.classList.toggle('active', active);
        });
    }

    function switchCalcTab(tabName) {
        document.querySelectorAll('.sub-switch-btn').forEach(b => b.classList.toggle('active', b.dataset.calcTab === tabName));
        document.querySelectorAll('.calc-pane').forEach(p => {
            const active = p.id === `calc-pane-${tabName}`;
            p.style.display = active ? 'block' : 'none';
            p.classList.toggle('active', active);
        });
    }

    // ==========================================
    // Calculator 1: Pace & Cardiac Efficiency
    // ==========================================
    function calculatePaceDiagnostics() {
        const distKm = parseFloat(document.getElementById('dist-select').value) || 10;
        const h = parseInt(document.getElementById('time-hour').value, 10) || 0;
        const m = parseInt(document.getElementById('time-min').value, 10) || 0;
        const s = parseInt(document.getElementById('time-sec').value, 10) || 0;
        const age = parseInt(document.getElementById('user-age').value, 10) || 35;
        const rpe = parseInt(document.getElementById('user-rpe').value, 10) || 7;
        const hrAvgInput = parseInt(document.getElementById('opt-hr-avg').value, 10);
        const hrRest = parseInt(document.getElementById('opt-hr-rest').value, 10) || 65;

        const totalSec = Math.max(60, h * 3600 + m * 60 + s);
        const vdot = estimateVDOT(distKm, totalSec);
        const basePaceSecPerKm = totalSec / distKm;

        const maxHr = Math.round(208 - 0.7 * age);
        const hrr = Math.max(40, maxHr - hrRest);
        const estHr = hrAvgInput > 80 ? hrAvgInput : Math.round(hrRest + hrr * (rpe === 4 ? 0.65 : rpe === 7 ? 0.82 : 0.92));

        const speedMPerMin = (distKm * 1000) / (totalSec / 60);
        const ef = speedMPerMin / estHr;

        document.getElementById('vdot-val').textContent = vdot.toFixed(1);
        document.getElementById('vdot-level').textContent = getVdotSummary(vdot);
        const ag = calculateAgeGrade(distKm, totalSec, age);
        document.getElementById('age-grade-val').textContent = `Age-Grade ${ag.score}% · Top ${ag.topPct}% for age ${age}`;

        document.getElementById('ef-val').textContent = ef.toFixed(2);
        const efBadge = document.getElementById('ef-badge');
        if (ef >= 1.5) {
            efBadge.textContent = 'High Aerobic Efficiency';
            efBadge.style.background = '#ECFDF5';
            efBadge.style.color = '#065F46';
        } else if (ef >= 1.2) {
            efBadge.textContent = 'Solid Aerobic Economy';
            efBadge.style.background = '#EFF6FF';
            efBadge.style.color = '#1E40AF';
        } else {
            efBadge.textContent = 'Building Aerobic Base';
            efBadge.style.background = '#FEF3C7';
            efBadge.style.color = '#92400E';
        }

        // Training paces derived from base pace + VDOT offset
        const unitLabel = currentUnit === 'mi' ? '/mi' : '/km';
        const easyLow = basePaceSecPerKm * 1.22;
        const easyHigh = basePaceSecPerKm * 1.34;
        const marLow = basePaceSecPerKm * 1.07;
        const marHigh = basePaceSecPerKm * 1.13;
        const thrLow = basePaceSecPerKm * 0.97;
        const thrHigh = basePaceSecPerKm * 1.01;
        const intLow = basePaceSecPerKm * 0.88;
        const intHigh = basePaceSecPerKm * 0.93;

        document.getElementById('pace-easy-val').textContent = `${fmtPaceFromKmSec(easyLow)} – ${fmtPaceFromKmSec(easyHigh)} ${unitLabel}`;
        document.getElementById('pace-marathon-val').textContent = `${fmtPaceFromKmSec(marLow)} – ${fmtPaceFromKmSec(marHigh)} ${unitLabel}`;
        document.getElementById('pace-threshold-val').textContent = `${fmtPaceFromKmSec(thrLow)} – ${fmtPaceFromKmSec(thrHigh)} ${unitLabel}`;
        document.getElementById('pace-interval-val').textContent = `${fmtPaceFromKmSec(intLow)} – ${fmtPaceFromKmSec(intHigh)} ${unitLabel}`;

        const z2 = `${Math.round(hrRest + hrr * 0.60)}–${Math.round(hrRest + hrr * 0.70)} bpm (Zone 2)`;
        const z3 = `${Math.round(hrRest + hrr * 0.70)}–${Math.round(hrRest + hrr * 0.80)} bpm (Zone 3)`;
        const z4 = `${Math.round(hrRest + hrr * 0.80)}–${Math.round(hrRest + hrr * 0.90)} bpm (Zone 4)`;
        const z5 = `${Math.round(hrRest + hrr * 0.90)}–${maxHr} bpm (Zone 5)`;

        document.getElementById('hr-easy-val').textContent = `Target HR: ${z2}`;
        document.getElementById('hr-marathon-val').textContent = `Target HR: ${z3}`;
        document.getElementById('hr-threshold-val').textContent = `Target HR: ${z4}`;
        document.getElementById('hr-interval-val').textContent = `Target HR: ${z5}`;

        renderAuto7DayPlan(easyLow, thrLow, marLow);
        renderRiegelTable(distKm, totalSec);
    }

    function renderAuto7DayPlan(easyPaceKm, thrPaceKm, marPaceKm) {
        const unitLabel = currentUnit === 'mi' ? '/mi' : '/km';
        const days = [
            { day: 'Day 1', title: 'Easy Aerobic Run', distKm: 6, badge: 'badge-easy', sub: `Zone 2 conversational pace (${fmtPaceFromKmSec(easyPaceKm)} ${unitLabel})` },
            { day: 'Day 2', title: 'Threshold Tempo', distKm: 7, badge: 'badge-tempo', sub: `20 min @ ${fmtPaceFromKmSec(thrPaceKm)} ${unitLabel} with warm-up/cool-down` },
            { day: 'Day 3', title: 'Recovery Jog', distKm: 5, badge: 'badge-easy', sub: 'Very easy shakeout to flush legs' },
            { day: 'Day 4', title: 'Complete Rest', distKm: 0, badge: 'badge-rest', sub: 'Mobility, hydration, and tendon recovery' },
            { day: 'Day 5', title: 'Easy + Strides', distKm: 6, badge: 'badge-easy', sub: 'Zone 2 run + 4×20s smooth strides' },
            { day: 'Day 6', title: 'Weekend Long Run', distKm: 14, badge: 'badge-long', sub: `Steady aerobic endurance (${fmtPaceFromKmSec(marPaceKm * 1.1)} ${unitLabel})` },
            { day: 'Day 7', title: 'Light Shakeout', distKm: 4, badge: 'badge-easy', sub: 'Short easy run or brisk walk' }
        ];
        auto7DayEvents = days;

        const container = document.getElementById('auto-7day-container');
        container.innerHTML = days.map(d => `
            <div class="schedule-day-card">
                <div class="schedule-day-row">
                    <span class="schedule-day-title"><strong>${d.day}</strong> · ${d.title}</span>
                    <span class="schedule-dist-badge ${d.badge}">${d.distKm > 0 ? fmtDist(d.distKm) : 'Rest'}</span>
                </div>
                <div class="schedule-day-sub">${d.sub}</div>
            </div>
        `).join('');
    }

    function renderRiegelTable(baseDistKm, baseSec) {
        const races = [
            { name: '5K', km: 5 },
            { name: '10K', km: 10 },
            { name: 'Half Marathon', km: 21.0975 },
            { name: 'Full Marathon', km: 42.195 }
        ];
        const unitLabel = currentUnit === 'mi' ? '/mi' : '/km';
        const tbody = document.getElementById('riegel-table-body');
        tbody.innerHTML = races.map(r => {
            const predSec = baseSec * Math.pow(r.km / baseDistKm, 1.06);
            const isBase = Math.abs(r.km - baseDistKm) < 0.05;
            const paceSecKm = predSec / r.km;
            return `
                <tr style="${isBase ? 'background-color:#EFF6FF; font-weight:700;' : ''}">
                    <td>${r.name} ${isBase ? '<span style="color:var(--primary-blue); font-size:0.75rem;">(Base)</span>' : ''}</td>
                    <td>${fmtDuration(predSec)}</td>
                    <td>${fmtPaceFromKmSec(paceSecKm)} ${unitLabel}</td>
                </tr>
            `;
        }).join('');
    }

    // ==========================================
    // Calculator 2: Treadmill Converter
    // ==========================================
    function renderTreadmillPresets() {
        const bar = document.getElementById('treadmill-preset-bar');
        const presets = currentUnit === 'mi'
            ? [5.0, 5.5, 6.0, 6.5, 7.0, 7.5, 8.0, 9.0]
            : [8.0, 9.0, 10.0, 11.0, 12.0, 13.0, 14.0, 15.0];

        bar.innerHTML = presets.map(v => {
            const kph = currentUnit === 'mi' ? v * KM_PER_MILE : v;
            const paceSecKm = 3600 / kph;
            const label = `${v.toFixed(1)} (${fmtPaceFromKmSec(paceSecKm)})`;
            return `<button type="button" class="filter-chip btn-tread-preset" data-val="${v}">${label}</button>`;
        }).join('');

        bar.querySelectorAll('.btn-tread-preset').forEach(btn => {
            btn.addEventListener('click', () => {
                document.getElementById('treadmill-speed-input').value = btn.dataset.val;
                syncTreadmillFromSpeed();
            });
        });
    }

    function updateTreadmillOutputs(kph) {
        const safeKph = Math.max(2, Math.min(30, kph));
        const mph = safeKph / KM_PER_MILE;
        const secPerKm = 3600 / safeKph;

        document.getElementById('tread-result-mile').textContent = fmtPaceFromKmSec(secPerKm, 'mi');
        document.getElementById('tread-result-km').textContent = fmtPaceFromKmSec(secPerKm, 'km');
        document.getElementById('tread-mph-badge').textContent = `${mph.toFixed(1)} mph`;
        document.getElementById('tread-kph-badge').textContent = `${safeKph.toFixed(1)} km/h`;

        const distances = [
            { label: '5K (3.1 mi)', km: 5 },
            { label: '10K (6.2 mi)', km: 10 },
            { label: 'Half Marathon (13.1 mi)', km: 21.0975 },
            { label: 'Full Marathon (26.2 mi)', km: 42.195 }
        ];
        document.getElementById('tread-times-tbody').innerHTML = distances.map(d => `
            <tr style="border-bottom:1px solid #F1F5F9;">
                <td style="padding:10px 14px; font-weight:700;">${d.label}</td>
                <td style="padding:10px 14px; font-weight:800; color:var(--primary-blue);">${fmtDuration(secPerKm * d.km)}</td>
            </tr>
        `).join('');
    }

    function syncTreadmillFromSpeed() {
        const speedInput = parseFloat(document.getElementById('treadmill-speed-input').value);
        if (!speedInput || speedInput <= 0) return;
        const kph = currentUnit === 'mi' ? speedInput * KM_PER_MILE : speedInput;
        const secPerKm = 3600 / kph;
        const displaySec = currentUnit === 'mi' ? secPerKm * KM_PER_MILE : secPerKm;
        const pMin = Math.floor(displaySec / 60);
        const pSec = Math.round(displaySec % 60);
        document.getElementById('treadmill-pace-min').value = pSec === 60 ? pMin + 1 : pMin;
        document.getElementById('treadmill-pace-sec').value = pSec === 60 ? '00' : String(pSec).padStart(2, '0');
        updateTreadmillOutputs(kph);
    }

    function syncTreadmillFromPace() {
        const pMin = parseInt(document.getElementById('treadmill-pace-min').value, 10) || 0;
        const pSec = parseInt(document.getElementById('treadmill-pace-sec').value, 10) || 0;
        const totalDisplaySec = Math.max(120, pMin * 60 + pSec);
        const secPerKm = currentUnit === 'mi' ? totalDisplaySec / KM_PER_MILE : totalDisplaySec;
        const kph = 3600 / secPerKm;
        const displaySpeed = currentUnit === 'mi' ? kph / KM_PER_MILE : kph;
        document.getElementById('treadmill-speed-input').value = displaySpeed.toFixed(1);
        updateTreadmillOutputs(kph);
    }

    // ==========================================
    // Calculator 3: Karvonen HR Zones
    // ==========================================
    function calculateHrZones() {
        const age = parseInt(document.getElementById('hrz-age').value, 10) || 35;
        const restHr = parseInt(document.getElementById('hrz-rest').value, 10) || 60;
        const customMax = parseInt(document.getElementById('hrz-custom-max').value, 10);
        const gender = document.querySelector('input[name="hrz-gender"]:checked')?.value || 'male';

        const tanaka = gender === 'female' ? Math.round(206 - 0.88 * age) : Math.round(208 - 0.7 * age);
        const maxHr = customMax > 120 ? customMax : tanaka;
        const hrr = Math.max(30, maxHr - restHr);

        document.getElementById('hrz-val-max').textContent = `${maxHr} bpm`;
        document.getElementById('hrz-lbl-max-method').textContent = customMax > 120 ? 'Measured Max HR' : (gender === 'female' ? 'Gulati Formula (206 − 0.88×age)' : 'Tanaka Formula (208 − 0.7×age)');
        document.getElementById('hrz-val-rest').textContent = `${restHr} bpm`;
        document.getElementById('hrz-val-hrr').textContent = `${hrr} bpm`;

        const simpleLow = Math.round((220 - age) * 0.6);
        const simpleHigh = Math.round((220 - age) * 0.7);
        const karvZ2Low = Math.round(restHr + hrr * 0.6);
        const karvZ2High = Math.round(restHr + hrr * 0.7);
        document.getElementById('hrz-fox-zone2').textContent = `${simpleLow}–${simpleHigh} bpm`;
        document.getElementById('hrz-karv-zone2').textContent = `${karvZ2Low}–${karvZ2High} bpm`;

        const zones = [
            { z: 'Zone 1', name: 'Recovery / Warm-up', pct: [0.50, 0.60], color: '#64748B', desc: 'Light movement, active recovery' },
            { z: 'Zone 2', name: 'Aerobic Base (Fat Burn)', pct: [0.60, 0.70], color: '#10B981', desc: 'Conversational pace, builds endurance' },
            { z: 'Zone 3', name: 'Tempo / Marathon Rhythm', pct: [0.70, 0.80], color: '#3B82F6', desc: 'Moderate aerobic push, race rhythm' },
            { z: 'Zone 4', name: 'Lactate Threshold', pct: [0.80, 0.90], color: '#F59E0B', desc: 'Hard sustained effort, raises speed ceiling' },
            { z: 'Zone 5', name: 'VO2max / Anaerobic', pct: [0.90, 1.00], color: '#EF4444', desc: 'Maximal intervals, short bursts' }
        ];

        const container = document.getElementById('hrZonesContainer');
        container.innerHTML = zones.map(item => {
            const low = Math.round(restHr + hrr * item.pct[0]);
            const high = Math.round(restHr + hrr * item.pct[1]);
            return `
                <div class="hr-zone-card" style="border-left-color:${item.color};">
                    <div>
                        <div style="font-weight:800; color:#0F172A; font-size:0.96rem;">${item.z} · ${item.name} (${Math.round(item.pct[0] * 100)}–${Math.round(item.pct[1] * 100)}% HRR)</div>
                        <div style="font-size:0.8rem; color:#64748B; margin-top:2px;">${item.desc}</div>
                    </div>
                    <div style="font-size:1.15rem; font-weight:900; color:${item.color};">${low}–${high} bpm</div>
                </div>
            `;
        }).join('');
    }

    // ==========================================
    // Calculator 4: Marathon Split Strategy
    // ==========================================
    function calculateMarathonStrategy() {
        const avgPaceKm = mpTargetTotalSec / 42.195;
        const unitLabel = currentUnit === 'mi' ? '/mi' : '/km';
        document.getElementById('mp-avg-pace').textContent = `${fmtPaceColon(avgPaceKm)} ${unitLabel}`;

        const h = Math.floor(mpTargetTotalSec / 3600);
        const m = Math.floor((mpTargetTotalSec % 3600) / 60);
        document.getElementById('mp-target-label').textContent = `Goal ${h}h ${String(m).padStart(2, '0')}m · Halfway avg ${fmtDuration(mpTargetTotalSec / 2)}`;

        const strategies = [
            { key: 'negative', name: 'Negative Split (Recommended)', deltaKm: 4, tag: 'Start controlled, finish strong', hr: 'Z2 → Z3 → Z4' },
            { key: 'even', name: 'Even Split', deltaKm: 0, tag: 'Steady metronome pacing', hr: 'Z2/Z3 steady' },
            { key: 'positive', name: 'Positive Split', deltaKm: -4, tag: 'Bank time early, hold on late', hr: 'Z3 → Z4 early' }
        ];

        const grid = document.getElementById('mp-strategy-grid');
        grid.innerHTML = strategies.map(st => {
            const firstHalfPace = avgPaceKm + st.deltaKm;
            const secondHalfPace = avgPaceKm - st.deltaKm;
            const active = mpActiveStrategy === st.key;
            return `
                <div class="strategy-card ${active ? 'active' : ''}" data-strategy="${st.key}">
                    <div style="font-weight:800; font-size:0.95rem; color:#0F172A;">${st.name}</div>
                    <div style="font-size:0.78rem; color:#64748B; margin:4px 0 8px;">${st.tag}</div>
                    <div style="font-size:0.84rem; font-weight:700; color:#1E40AF;">1st Half: ${fmtPaceColon(firstHalfPace)} ${unitLabel}</div>
                    <div style="font-size:0.84rem; font-weight:700; color:#2563EB;">2nd Half: ${fmtPaceColon(secondHalfPace)} ${unitLabel}</div>
                </div>
            `;
        }).join('');

        grid.querySelectorAll('.strategy-card').forEach(card => {
            card.addEventListener('click', () => {
                mpActiveStrategy = card.dataset.strategy;
                calculateMarathonStrategy();
            });
        });

        const selected = strategies.find(s => s.key === mpActiveStrategy) || strategies[0];
        const firstHalfPaceKm = avgPaceKm + selected.deltaKm;
        const secondHalfPaceKm = avgPaceKm - selected.deltaKm;

        const checkpoints = currentUnit === 'mi'
            ? [
                { label: '5 mi', km: 5 * KM_PER_MILE, half: 1, hr: 'Zone 2' },
                { label: '10 mi', km: 10 * KM_PER_MILE, half: 1, hr: 'Zone 2–3' },
                { label: 'Half (13.1 mi)', km: 21.0975, half: 1, hr: 'Zone 3' },
                { label: '20 mi', km: 20 * KM_PER_MILE, half: 2, hr: 'Zone 3–4' },
                { label: 'Finish (26.2 mi)', km: 42.195, half: 2, hr: 'Zone 4' }
            ]
            : [
                { label: '5 km', km: 5, half: 1, hr: 'Zone 2' },
                { label: '10 km', km: 10, half: 1, hr: 'Zone 2–3' },
                { label: 'Half (21.1 km)', km: 21.0975, half: 1, hr: 'Zone 3' },
                { label: '30 km', km: 30, half: 2, hr: 'Zone 3–4' },
                { label: 'Finish (42.2 km)', km: 42.195, half: 2, hr: 'Zone 4' }
            ];

        document.getElementById('mp-split-tbody').innerHTML = checkpoints.map(cp => {
            const cumSec = cp.km <= 21.0975
                ? cp.km * firstHalfPaceKm
                : 21.0975 * firstHalfPaceKm + (cp.km - 21.0975) * secondHalfPaceKm;
            const segPaceKm = cp.half === 1 ? firstHalfPaceKm : secondHalfPaceKm;
            return `
                <tr style="border-bottom:1px solid #F1F5F9;">
                    <td style="padding:10px 12px; font-weight:700;">${cp.label}</td>
                    <td style="padding:10px 12px; font-weight:700; color:#2563EB;">${fmtPaceColon(segPaceKm)} ${unitLabel}</td>
                    <td style="padding:10px 12px; color:#475569;">${cp.hr}</td>
                    <td style="padding:10px 12px; font-weight:800; color:#0F172A;">${fmtHMS(cumSec)}</td>
                </tr>
            `;
        }).join('');
    }

    // ==========================================
    // View 2: Custom 7-Day Training Planner
    // ==========================================
    function generateCustomPlan() {
        const pbDistKm = parseFloat(document.getElementById('plan-pb-dist').value) || 10;
        const h = parseInt(document.getElementById('plan-pb-hour').value, 10) || 0;
        const m = parseInt(document.getElementById('plan-pb-min').value, 10) || 0;
        const s = parseInt(document.getElementById('plan-pb-sec').value, 10) || 0;
        const goalDistKm = parseFloat(document.getElementById('plan-goal-dist').value) || 21.0975;
        const runDays = parseInt(document.getElementById('plan-days-per-week').value, 10) || 5;

        const pbSec = Math.max(60, h * 3600 + m * 60 + s);
        const basePaceKm = pbSec / pbDistKm;
        const unitLabel = currentUnit === 'mi' ? '/mi' : '/km';

        const easyPace = fmtPaceFromKmSec(basePaceKm * 1.25);
        const tempoPace = fmtPaceFromKmSec(basePaceKm * 0.99);
        const longPace = fmtPaceFromKmSec(basePaceKm * 1.18);

        const baseScale = goalDistKm >= 42 ? 1.4 : goalDistKm >= 21 ? 1.15 : 0.85;
        const templates = {
            3: [
                { day: 'Tue', title: 'Easy Aerobic Run', km: Math.round(6 * baseScale), badge: 'badge-easy', sub: `Zone 2 @ ${easyPace} ${unitLabel}` },
                { day: 'Thu', title: 'Quality Tempo Run', km: Math.round(7 * baseScale), badge: 'badge-tempo', sub: `20 min @ ${tempoPace} ${unitLabel}` },
                { day: 'Sun', title: 'Weekend Long Run', km: Math.round(12 * baseScale), badge: 'badge-long', sub: `Steady @ ${longPace} ${unitLabel}` }
            ],
            4: [
                { day: 'Tue', title: 'Easy Aerobic Run', km: Math.round(6 * baseScale), badge: 'badge-easy', sub: `Zone 2 @ ${easyPace} ${unitLabel}` },
                { day: 'Thu', title: 'Threshold Tempo', km: Math.round(8 * baseScale), badge: 'badge-tempo', sub: `25 min @ ${tempoPace} ${unitLabel}` },
                { day: 'Sat', title: 'Shakeout + Strides', km: Math.round(5 * baseScale), badge: 'badge-easy', sub: `Easy @ ${easyPace} ${unitLabel} + 4 strides` },
                { day: 'Sun', title: 'Weekend Long Run', km: Math.round(14 * baseScale), badge: 'badge-long', sub: `Steady @ ${longPace} ${unitLabel}` }
            ],
            5: [
                { day: 'Mon', title: 'Easy Aerobic Run', km: Math.round(6 * baseScale), badge: 'badge-easy', sub: `Zone 2 @ ${easyPace} ${unitLabel}` },
                { day: 'Wed', title: 'Threshold Tempo', km: Math.round(8 * baseScale), badge: 'badge-tempo', sub: `25 min @ ${tempoPace} ${unitLabel}` },
                { day: 'Thu', title: 'Recovery Jog', km: Math.round(5 * baseScale), badge: 'badge-easy', sub: `Very easy @ ${easyPace} ${unitLabel}` },
                { day: 'Sat', title: 'Easy + Strides', km: Math.round(6 * baseScale), badge: 'badge-easy', sub: `Easy @ ${easyPace} ${unitLabel} + 4 strides` },
                { day: 'Sun', title: 'Weekend Long Run', km: Math.round(15 * baseScale), badge: 'badge-long', sub: `Steady @ ${longPace} ${unitLabel}` }
            ],
            6: [
                { day: 'Mon', title: 'Easy Aerobic Run', km: Math.round(7 * baseScale), badge: 'badge-easy', sub: `Zone 2 @ ${easyPace} ${unitLabel}` },
                { day: 'Tue', title: 'Recovery Jog', km: Math.round(5 * baseScale), badge: 'badge-easy', sub: `Light shakeout` },
                { day: 'Wed', title: 'Threshold Tempo', km: Math.round(9 * baseScale), badge: 'badge-tempo', sub: `30 min @ ${tempoPace} ${unitLabel}` },
                { day: 'Fri', title: 'Easy Aerobic Run', km: Math.round(7 * baseScale), badge: 'badge-easy', sub: `Zone 2 @ ${easyPace} ${unitLabel}` },
                { day: 'Sat', title: 'Easy + Strides', km: Math.round(6 * baseScale), badge: 'badge-easy', sub: `4×20s strides` },
                { day: 'Sun', title: 'Weekend Long Run', km: Math.round(16 * baseScale), badge: 'badge-long', sub: `Steady @ ${longPace} ${unitLabel}` }
            ]
        };

        const plan = templates[runDays] || templates[5];
        customPlannerEvents = plan.map(p => ({ day: p.day, title: p.title, distKm: p.km, sub: p.sub }));
        const totalKm = plan.reduce((acc, item) => acc + item.km, 0);

        document.getElementById('planner-weekly-total').textContent = `Weekly Volume: ${fmtDist(totalKm)}`;
        document.getElementById('planner-schedule-list').innerHTML = plan.map(p => `
            <div class="schedule-day-card">
                <div class="schedule-day-row">
                    <span class="schedule-day-title"><strong>${p.day}</strong> · ${p.title}</span>
                    <span class="schedule-dist-badge ${p.badge}">${fmtDist(p.km)}</span>
                </div>
                <div class="schedule-day-sub">${p.sub}</div>
            </div>
        `).join('');
    }

    // ==========================================
    // ICS Calendar & PNG Card Export
    // ==========================================
    function triggerICSDownload(events, filename) {
        if (!events.length) return;
        const now = new Date();
        let ics = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//RunAnalyz//EN\r\n';
        events.forEach((ev, idx) => {
            const d = new Date(now.getTime() + (idx + 1) * 86400000);
            const yyyymmdd = d.toISOString().slice(0, 10).replace(/-/g, '');
            const summary = `${ev.title}${ev.distKm ? ` (${fmtDist(ev.distKm)})` : ''}`;
            ics += `BEGIN:VEVENT\r\nDTSTART;VALUE=DATE:${yyyymmdd}\r\nSUMMARY:${summary}\r\nDESCRIPTION:${ev.sub}\r\nEND:VEVENT\r\n`;
        });
        ics += 'END:VCALENDAR\r\n';
        const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    }

    function downloadSummaryCard(title, heroLabel, heroValue, rows) {
        const canvas = document.createElement('canvas');
        canvas.width = 1080;
        canvas.height = 1350;
        const ctx = canvas.getContext('2d');

        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(0, 0, 1080, 1350);

        ctx.fillStyle = '#2563EB';
        ctx.fillRect(0, 0, 1080, 220);

        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 46px sans-serif';
        ctx.fillText('RunAnalyz', 72, 100);
        ctx.font = 'bold 30px sans-serif';
        ctx.fillStyle = '#DBEAFE';
        ctx.fillText(title, 72, 160);

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(72, 270, 936, 260);
        ctx.strokeStyle = '#E2E8F0';
        ctx.lineWidth = 3;
        ctx.strokeRect(72, 270, 936, 260);

        ctx.fillStyle = '#64748B';
        ctx.font = 'bold 28px sans-serif';
        ctx.fillText(heroLabel, 112, 345);
        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 84px sans-serif';
        ctx.fillText(heroValue, 112, 460);

        let y = 590;
        rows.forEach(([label, val]) => {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(72, y, 936, 115);
            ctx.strokeStyle = '#E2E8F0';
            ctx.strokeRect(72, y, 936, 115);

            ctx.fillStyle = '#475569';
            ctx.font = 'bold 28px sans-serif';
            ctx.fillText(label, 112, y + 68);

            ctx.fillStyle = '#2563EB';
            ctx.font = 'bold 34px sans-serif';
            ctx.textAlign = 'right';
            ctx.fillText(val, 968, y + 68);
            ctx.textAlign = 'left';
            y += 135;
        });

        ctx.fillStyle = '#64748B';
        ctx.font = 'bold 26px sans-serif';
        ctx.fillText('https://runanalyz.com/en/', 72, 1280);

        const a = document.createElement('a');
        a.href = canvas.toDataURL('image/png');
        a.download = 'runanalyz-summary.png';
        a.click();
    }

    function copyShareUrl(tab, btnEl) {
        const url = `${location.origin}${location.pathname}?tab=${tab}&unit=${currentUnit}`;
        navigator.clipboard.writeText(url).then(() => {
            const orig = btnEl.textContent;
            btnEl.textContent = '✅ Copied!';
            setTimeout(() => { btnEl.textContent = orig; }, 1600);
        });
    }

    // ==========================================
    // Init
    // ==========================================
    document.addEventListener('DOMContentLoaded', () => {
        const params = new URLSearchParams(location.search);
        const paramUnit = params.get('unit');
        if (paramUnit === 'mi' || paramUnit === 'km') {
            currentUnit = paramUnit;
        }
        applyUnitLabels();

        document.querySelectorAll('.unit-btn').forEach(btn => {
            btn.addEventListener('click', () => setUnit(btn.dataset.unit));
        });

        document.querySelectorAll('.segment-btn').forEach(btn => {
            btn.addEventListener('click', () => switchMainView(btn.dataset.view));
        });

        document.querySelectorAll('.sub-switch-btn').forEach(btn => {
            btn.addEventListener('click', () => switchCalcTab(btn.dataset.calcTab));
        });

        // Calculator 1
        document.getElementById('btn-calc-pace').addEventListener('click', calculatePaceDiagnostics);
        document.getElementById('btn-download-auto-ics').addEventListener('click', () => triggerICSDownload(auto7DayEvents, 'runanalyz-7day-plan.ics'));
        document.getElementById('btn-save-pace-card').addEventListener('click', () => {
            downloadSummaryCard(
                'Running Pace & Efficiency',
                'Estimated VDOT Fitness',
                document.getElementById('vdot-val').textContent,
                [
                    ['Easy (Zone 2)', document.getElementById('pace-easy-val').textContent],
                    ['Marathon Pace', document.getElementById('pace-marathon-val').textContent],
                    ['Threshold Tempo', document.getElementById('pace-threshold-val').textContent],
                    ['VO2max Interval', document.getElementById('pace-interval-val').textContent]
                ]
            );
        });
        document.getElementById('btn-share-pace-url').addEventListener('click', function () { copyShareUrl('pace', this); });

        // Calculator 2
        renderTreadmillPresets();
        document.getElementById('treadmill-speed-input').value = currentUnit === 'mi' ? '6.2' : '10.0';
        syncTreadmillFromSpeed();
        document.getElementById('treadmill-speed-input').addEventListener('input', syncTreadmillFromSpeed);
        document.getElementById('treadmill-pace-min').addEventListener('input', syncTreadmillFromPace);
        document.getElementById('treadmill-pace-sec').addEventListener('input', syncTreadmillFromPace);

        // Calculator 3
        ['hrz-age', 'hrz-rest', 'hrz-custom-max'].forEach(id => {
            document.getElementById(id).addEventListener('input', calculateHrZones);
        });
        document.querySelectorAll('input[name="hrz-gender"]').forEach(r => r.addEventListener('change', calculateHrZones));
        document.getElementById('btn-copy-hr-zones').addEventListener('click', () => {
            const text = Array.from(document.querySelectorAll('#hrZonesContainer .hr-zone-card')).map(c => c.innerText.replace(/\n+/g, ' — ')).join('\n');
            navigator.clipboard.writeText(text).then(() => {
                const lbl = document.getElementById('copy-hr-btn-text');
                lbl.textContent = 'Copied!';
                setTimeout(() => { lbl.textContent = 'Copy Watch Settings'; }, 1600);
            });
        });
        document.getElementById('btn-save-hr-card').addEventListener('click', () => {
            const cards = Array.from(document.querySelectorAll('#hrZonesContainer .hr-zone-card'));
            const rows = cards.slice(0, 4).map(c => [c.querySelector('div div').textContent.split(' (')[0], c.lastElementChild.textContent]);
            downloadSummaryCard('Karvonen Heart Rate Zones', 'Heart Rate Reserve (HRR)', document.getElementById('hrz-val-hrr').textContent, rows);
        });
        document.getElementById('btn-share-hr-url').addEventListener('click', function () { copyShareUrl('hrzone', this); });

        // Calculator 4
        document.querySelectorAll('.mp-preset-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.mp-preset-btn').forEach(b => b.classList.remove('active'));
                btn.classList.add('active');
                mpTargetTotalSec = parseInt(btn.dataset.sec, 10) || 14399;
                document.getElementById('mp-hour').value = Math.floor(mpTargetTotalSec / 3600);
                document.getElementById('mp-min').value = Math.floor((mpTargetTotalSec % 3600) / 60);
                calculateMarathonStrategy();
            });
        });
        ['mp-hour', 'mp-min'].forEach(id => {
            document.getElementById(id).addEventListener('input', () => {
                const h = parseInt(document.getElementById('mp-hour').value, 10) || 0;
                const m = parseInt(document.getElementById('mp-min').value, 10) || 0;
                mpTargetTotalSec = Math.max(3600, h * 3600 + m * 60);
                document.querySelectorAll('.mp-preset-btn').forEach(b => b.classList.remove('active'));
                calculateMarathonStrategy();
            });
        });
        document.getElementById('btn-save-marathon-card').addEventListener('click', () => {
            const rows = Array.from(document.querySelectorAll('#mp-split-tbody tr')).slice(0, 4).map(tr => [
                tr.children[0].textContent,
                `${tr.children[1].textContent} (${tr.children[3].textContent})`
            ]);
            downloadSummaryCard('Marathon Split Strategy', 'Target Avg Pace', document.getElementById('mp-avg-pace').textContent, rows);
        });
        document.getElementById('btn-share-marathon-url').addEventListener('click', function () { copyShareUrl('marathon', this); });

        // Planner
        document.getElementById('btn-generate-plan').addEventListener('click', generateCustomPlan);
        document.getElementById('btn-download-custom-ics').addEventListener('click', () => triggerICSDownload(customPlannerEvents, 'runanalyz-custom-plan.ics'));

        // Initial calculations
        calculatePaceDiagnostics();
        calculateHrZones();
        calculateMarathonStrategy();
        generateCustomPlan();

        // Deep-link handling
        const view = params.get('view');
        const tab = params.get('tab');
        if (view === 'planner') switchMainView('planner');
        if (tab && ['pace', 'treadmill', 'hrzone', 'marathon'].includes(tab)) switchCalcTab(tab);
    });
})();
