import { TripStore, MediaStore, SettingsStore, exportAllData, importAllData } from '../store.js';
import { showModal, hideModal, showConfirm, showToast } from '../app.js';

const FOOD_MAP_URL = 'https://voanhkhoa2507.github.io/food-map/';

let currentHomeTab = 'trips'; // 'trips' | 'maps'
let currentStatusFilter = 'all'; // 'all' | 'ongoing' | 'upcoming' | 'planned' | 'completed'
let homeObjectUrls = [];
let hasAnimatedCounters = false;
let isMapExpanded = false;
let mapEscListener = null;

function clearHomeUrls() {
  homeObjectUrls.forEach((url) => URL.revokeObjectURL(url));
  homeObjectUrls = [];
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getLocalTodayStr(d = new Date()) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function daysBetween(fromDateStr, toDateStr) {
  const from = new Date(`${fromDateStr}T00:00:00`);
  const to = new Date(`${toDateStr}T00:00:00`);
  return Math.round((to - from) / 86400000);
}

function hashString(str) {
  let hash = 0;
  const text = String(str || '');
  for (let i = 0; i < text.length; i++) {
    hash = ((hash << 5) - hash) + text.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

function getTripStatusInfo(trip, todayStr) {
  const start = trip.startDate || '';
  const end = trip.endDate || start;

  if (start && start <= todayStr && end >= todayStr) {
    return {
      key: 'ongoing',
      label: 'Đang đi',
      badge: 'Đang đi',
      detail: 'Đang tận hưởng chuyến đi',
      icon: '🟢',
      cardClass: 'trip-status-ongoing'
    };
  }

  if ((trip.endDate && trip.endDate < todayStr) || (!trip.endDate && start && start < todayStr)) {
    return {
      key: 'completed',
      label: 'Đã đi',
      badge: 'Đã đi',
      detail: 'Hành trình kỷ niệm',
      icon: '✓',
      cardClass: 'trip-status-completed'
    };
  }

  if (start && start > todayStr) {
    const daysLeft = daysBetween(todayStr, start);
    if (daysLeft <= 30) {
      return {
        key: 'upcoming',
        label: 'Sắp đi',
        badge: `Sắp đi · ${daysLeft} ngày`,
        detail: `Khởi hành sau ${daysLeft} ngày`,
        icon: '✈️',
        cardClass: 'trip-status-upcoming'
      };
    }
    return {
      key: 'planned',
      label: 'Chưa đi',
      badge: `Chưa đi · ${daysLeft} ngày`,
      detail: `Còn ${daysLeft} ngày nữa`,
      icon: '🗓️',
      cardClass: 'trip-status-planned'
    };
  }

  return {
    key: 'planned',
    label: 'Chưa đi',
    badge: 'Chưa đi · Chưa chốt lịch',
    detail: 'Đang lên kế hoạch',
    icon: '🗓️',
    cardClass: 'trip-status-planned'
  };
}

function sortTripsFarthestFirst(trips) {
  return [...trips].sort((a, b) => {
    const keyA = a.startDate || '9999-12-31';
    const keyB = b.startDate || '9999-12-31';
    if (keyA !== keyB) return keyB.localeCompare(keyA);

    const endA = a.endDate || keyA;
    const endB = b.endDate || keyB;
    if (endA !== endB) return endB.localeCompare(endA);

    return String(b.id || '').localeCompare(String(a.id || ''));
  });
}

function animateCounters(root) {
  const targets = root.querySelectorAll('[data-countup]');
  if (!targets.length) return;

  const duration = 650;
  const startTime = performance.now();

  function frame(now) {
    const progress = Math.min(1, (now - startTime) / duration);
    const eased = 1 - Math.pow(1 - progress, 3);
    targets.forEach((el) => {
      const targetVal = Number(el.getAttribute('data-countup')) || 0;
      el.textContent = String(Math.round(targetVal * eased));
    });
    if (progress < 1) {
      requestAnimationFrame(frame);
    }
  }

  requestAnimationFrame(frame);
}

function attachSpotlightEffect(root) {
  if (!root || root.dataset.spotlightBound) return;
  root.dataset.spotlightBound = 'true';
  const selector = '.trip-card, .love-card, .maps-hero-card, .day-card, .clay-card, .receipt-card, .media-card';
  root.addEventListener('pointermove', (e) => {
    const card = e.target.closest(selector);
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    card.style.setProperty('--mouse-x', `${x.toFixed(1)}%`);
    card.style.setProperty('--mouse-y', `${y.toFixed(1)}%`);
  });
}

function syncMapBodyLock() {
  document.body.classList.toggle('map-expanded-lock', isMapExpanded && currentHomeTab === 'maps');
}

export function renderHome(container, { forceFullRender = false } = {}) {
  const settings = SettingsStore.get();
  const trips = TripStore.getAll();

  const today = new Date();
  const todayStr = getLocalTodayStr(today);

  // Calculate Love Days using local calendar dates
  const anniStr = settings.anniversaryDate || '2024-01-01';
  const loveDays = Math.max(1, daysBetween(anniStr, todayStr));

  // Calculate Upcoming Trip Countdown
  const upcomingTrips = trips
    .filter((t) => t.startDate && t.startDate >= todayStr)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));

  let countdownHtml = '<span class="stat-text-soft">Sẵn sàng đi chơi ✨</span>';
  let countdownSub = 'Chưa có lịch trình sắp tới';
  if (upcomingTrips.length > 0) {
    const nextTrip = upcomingTrips[0];
    const daysLeft = Math.max(0, daysBetween(todayStr, nextTrip.startDate));
    if (daysLeft === 0) {
      countdownHtml = '<span class="stat-text-soft">Khởi hành hôm nay! ✈️</span>';
    } else {
      countdownHtml = `<span data-countup="${daysLeft}">${hasAnimatedCounters ? daysLeft : 0}</span> <small>ngày nữa</small>`;
    }
    countdownSub = `✈️ ${escapeHtml(nextTrip.name)} (${formatDate(nextTrip.startDate)})`;
  }

  // Calculate Days Apart
  let daysApartHtml = '<span class="stat-text-soft">Chưa có chuyến đi</span>';
  let daysApartSub = 'Hãy lên lịch trình nhé!';

  const isCurrentlyOnTrip = trips.some(
    (t) => t.startDate && t.startDate <= todayStr && (t.endDate || t.startDate) >= todayStr
  );

  if (isCurrentlyOnTrip) {
    daysApartHtml = '<span class="stat-text-soft">Đang bên nhau 🥰</span>';
    daysApartSub = 'Tận hưởng khoảnh khắc này!';
  } else {
    const pastTrips = trips
      .filter((t) => (t.endDate || t.startDate) && (t.endDate || t.startDate) < todayStr)
      .sort((a, b) => (b.endDate || b.startDate).localeCompare(a.endDate || a.startDate));

    if (pastTrips.length > 0) {
      const lastTrip = pastTrips[0];
      const lastEndDate = lastTrip.endDate || lastTrip.startDate;
      const daysApart = Math.max(0, daysBetween(lastEndDate, todayStr));

      if (daysApart === 0) {
        daysApartHtml = '<span class="stat-text-soft">Vừa gặp hôm nay 🥰</span>';
        daysApartSub = 'Chưa xa ngày nào';
      } else {
        daysApartHtml = `<span data-countup="${daysApart}">${hasAnimatedCounters ? daysApart : 0}</span> <small>ngày</small>`;
        daysApartSub = `Kể từ: ${escapeHtml(lastTrip.name)}`;
      }
    }
  }

  // Protect embedded Food Map from background Firestore onSnapshot re-render flicker
  if (!forceFullRender && currentHomeTab === 'maps' && container.querySelector('#food-map-iframe')) {
    const tripCountBadge = container.querySelector('[data-tab="trips"] .tab-count');
    if (tripCountBadge) tripCountBadge.textContent = String(trips.length);
    const loveVal = container.querySelector('#stat-love-val');
    if (loveVal) loveVal.innerHTML = `${loveDays} <small>ngày</small>`;
    const apartVal = container.querySelector('#stat-apart-val');
    if (apartVal) apartVal.innerHTML = daysApartHtml;
    const nextVal = container.querySelector('#stat-next-val');
    if (nextVal) nextVal.innerHTML = countdownHtml;
    return;
  }

  if (currentHomeTab !== 'maps') {
    isMapExpanded = false;
  }
  syncMapBodyLock();

  if (mapEscListener) {
    window.removeEventListener('keydown', mapEscListener);
    mapEscListener = null;
  }

  clearHomeUrls();

  container.innerHTML = `
    <div class="app-header fade-in">
      <div class="hero-eyebrow">✨ HÀNH TRÌNH CỦA HAI ĐỨA</div>
      <h1>${escapeHtml(settings.coupleTitle || 'Lynsey & Vak 💕')}</h1>

      <div class="import-export-bar mt-16">
        <button class="btn btn-secondary btn-sm" id="btn-import">📥 Nhập dữ liệu</button>
        <button class="btn btn-secondary btn-sm" id="btn-export">📤 Xuất dữ liệu</button>
        <button class="btn btn-secondary btn-sm" id="btn-header-settings" title="Cài đặt">⚙️ Cài đặt</button>
        <input type="file" id="file-import" accept=".json" style="display: none;" />
      </div>
    </div>

    <!-- Love Days, Days Apart & Countdown Bento Banner -->
    <div class="love-widget-container slide-up">
      <div class="love-card love-card--rose">
        <div class="love-card-icon">💖</div>
        <div class="love-card-body">
          <div class="love-card-title">BÊN NHAU ĐƯỢC</div>
          <div class="love-card-val" id="stat-love-val"><span data-countup="${loveDays}">${hasAnimatedCounters ? loveDays : 0}</span> <small>ngày</small></div>
          <div class="love-card-sub">Kỷ niệm: ${formatDate(anniStr)}</div>
        </div>
        <button class="btn-icon btn-sm love-card-edit-btn" id="btn-edit-settings" title="Chỉnh ngày kỷ niệm">⚙️</button>
      </div>

      <div class="love-card love-card--lavender">
        <div class="love-card-icon">🥺</div>
        <div class="love-card-body">
          <div class="love-card-title">XA NHAU ĐƯỢC</div>
          <div class="love-card-val" id="stat-apart-val">${daysApartHtml}</div>
          <div class="love-card-sub">${daysApartSub}</div>
        </div>
      </div>

      <div class="love-card love-card--sky">
        <div class="love-card-icon">✈️</div>
        <div class="love-card-body">
          <div class="love-card-title">CHUYẾN ĐI SẮP TỚI</div>
          <div class="love-card-val" id="stat-next-val">${countdownHtml}</div>
          <div class="love-card-sub">${countdownSub}</div>
        </div>
      </div>
    </div>

    <!-- Home Section Navigation Tabs -->
    <div class="home-section-tabs">
      <button class="home-section-btn ${currentHomeTab === 'trips' ? 'active' : ''}" data-tab="trips">
        <span>✈️ Chuyến đi</span>
        <span class="tab-count">${trips.length}</span>
      </button>
      <button class="home-section-btn ${currentHomeTab === 'maps' ? 'active' : ''}" data-tab="maps">
        <span>🗺️ Maps</span>
        <span class="tab-badge-new">Food</span>
      </button>
    </div>

    <div id="home-main-content"></div>
    <button class="btn-fab" id="btn-add-trip" title="Thêm chuyến đi mới" style="${currentHomeTab === 'trips' ? '' : 'display:none;'}">+</button>
  `;

  if (!hasAnimatedCounters) {
    animateCounters(container);
    hasAnimatedCounters = true;
  }

  attachSpotlightEffect(container);

  const mainContent = document.getElementById('home-main-content');
  const btnFab = document.getElementById('btn-add-trip');

  container.querySelectorAll('.home-section-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTab = btn.getAttribute('data-tab');
      if (targetTab === currentHomeTab) return;
      currentHomeTab = targetTab;
      renderHome(container, { forceFullRender: true });
    });
  });

  document.getElementById('btn-edit-settings')?.addEventListener('click', () => openSettingsModal());
  document.getElementById('btn-header-settings')?.addEventListener('click', () => openSettingsModal());

  document.getElementById('btn-export')?.addEventListener('click', async () => {
    try {
      const blob = await exportAllData();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `trip_data_${getLocalTodayStr()}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Đã xuất toàn bộ dữ liệu');
    } catch (e) {
      showToast('Lỗi khi xuất dữ liệu', 'error');
    }
  });

  const btnImport = document.getElementById('btn-import');
  const fileImport = document.getElementById('file-import');
  btnImport?.addEventListener('click', () => fileImport.click());
  fileImport?.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (file) {
      try {
        await importAllData(file);
        renderHome(container, { forceFullRender: true });
        showToast('Đã nhập dữ liệu thành công');
      } catch (err) {
        showToast('Lỗi khi nhập dữ liệu', 'error');
      }
    }
    fileImport.value = '';
  });

  btnFab?.addEventListener('click', () => openTripModal());

  if (currentHomeTab === 'trips') {
    renderTripsTab(mainContent);
  } else {
    renderMapsTab(mainContent);
  }

  function renderTripsTab(target) {
    clearHomeUrls();

    if (trips.length === 0) {
      target.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">✈️</div>
          <h3 class="empty-state-title">Chưa có chuyến đi nào</h3>
          <p class="empty-state-text">Hãy thêm chuyến đi đầu tiên của hai bạn nhé!</p>
          <button class="btn btn-primary mt-16" id="btn-add-first-trip">+ Thêm chuyến đi</button>
        </div>
      `;
      document.getElementById('btn-add-first-trip')?.addEventListener('click', () => openTripModal());
      return;
    }

    const sortedTrips = sortTripsFarthestFirst(trips);
    const enrichedTrips = sortedTrips.map((trip) => ({
      trip,
      status: getTripStatusInfo(trip, todayStr)
    }));

    const counts = {
      all: enrichedTrips.length,
      ongoing: enrichedTrips.filter((x) => x.status.key === 'ongoing').length,
      upcoming: enrichedTrips.filter((x) => x.status.key === 'upcoming').length,
      planned: enrichedTrips.filter((x) => x.status.key === 'planned').length,
      completed: enrichedTrips.filter((x) => x.status.key === 'completed').length
    };

    const filterDefs = [
      { key: 'all', label: 'Tất cả', icon: '✨' },
      { key: 'ongoing', label: 'Đang đi', icon: '🟢' },
      { key: 'upcoming', label: 'Sắp đi', icon: '✈️' },
      { key: 'planned', label: 'Chưa đi', icon: '🗓️' },
      { key: 'completed', label: 'Đã đi', icon: '✓' }
    ];

    const filteredTrips =
      currentStatusFilter === 'all'
        ? enrichedTrips
        : enrichedTrips.filter((x) => x.status.key === currentStatusFilter);

    target.innerHTML = `
      <div class="trip-filter-bar" role="tablist" aria-label="Lọc trạng thái chuyến đi">
        ${filterDefs
          .map(
            (f) => `
          <button class="trip-filter-chip ${currentStatusFilter === f.key ? 'active' : ''}" data-filter="${f.key}">
            <span>${f.icon} ${f.label}</span>
            <span class="trip-filter-count">${counts[f.key]}</span>
          </button>
        `
          )
          .join('')}
      </div>
      <div class="trip-grid"></div>
    `;

    target.querySelectorAll('.trip-filter-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        currentStatusFilter = chip.getAttribute('data-filter');
        renderTripsTab(target);
      });
    });

    const grid = target.querySelector('.trip-grid');

    if (filteredTrips.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1; min-height: 240px;">
          <div class="empty-state-icon" style="font-size: 3.2rem;">🔍</div>
          <h3 class="empty-state-title">Không có chuyến đi nào ở mục này</h3>
          <p class="empty-state-text">Thử chọn bộ lọc khác hoặc tạo một chuyến đi mới nhé!</p>
          <button class="btn btn-secondary btn-sm" id="btn-reset-filter">Xem tất cả chuyến đi</button>
        </div>
      `;
      target.querySelector('#btn-reset-filter')?.addEventListener('click', () => {
        currentStatusFilter = 'all';
        renderTripsTab(target);
      });
      return;
    }

    filteredTrips.forEach(({ trip, status }, index) => {
      const card = document.createElement('div');
      card.className = `trip-card ${status.cardClass} clay-card--interactive slide-up`;
      card.style.setProperty('--stagger', String(index));
      card.style.animationDelay = `${Math.min(index, 8) * 0.06}s`;

      const startDate = trip.startDate ? formatDate(trip.startDate) : 'Chưa chốt';
      const endDate = trip.endDate ? formatDate(trip.endDate) : 'Chưa chốt';
      const gradIndex = hashString(trip.id || trip.name) % 5;
      const daysCount = (trip.days || []).length;
      const detailLine = daysCount > 0 ? `${daysCount} ngày lịch trình` : status.detail;

      card.innerHTML = `
        <div class="trip-card-image cover-grad-${gradIndex}" id="cover-${trip.id}">
          <div class="trip-card-badges">
            <span class="trip-loc-pill">📍 ${escapeHtml(trip.destination || 'Chưa rõ')}</span>
            <span class="trip-status-badge status-badge-${status.key}">
              ${status.key === 'ongoing' ? '<span class="live-dot"></span>' : `<span>${status.icon}</span>`}
              <span>${status.badge}</span>
            </span>
          </div>
          <div class="trip-cover-placeholder">
            <span class="trip-cover-emoji">${status.key === 'completed' ? '📸' : '✈️'}</span>
          </div>
        </div>
        <div class="trip-card-body">
          <div class="trip-card-title">${escapeHtml(trip.name)}</div>
          <div class="trip-card-meta">
            <span>📅 ${startDate} — ${endDate}</span>
            <span class="trip-meta-dot">•</span>
            <span>${escapeHtml(detailLine)}</span>
          </div>
          <div class="trip-card-footer">
            <span class="trip-card-cta">Xem hành trình <span class="cta-arrow">→</span></span>
            <div class="trip-card-actions">
              <button class="btn-icon btn-edit-trip" data-id="${trip.id}" title="Sửa thông tin">✏️</button>
              <button class="btn-icon btn-delete-trip" data-id="${trip.id}" title="Xóa chuyến đi">🗑️</button>
            </div>
          </div>
        </div>
      `;

      card.addEventListener('click', (e) => {
        if (!e.target.closest('.trip-card-actions')) {
          window.location.hash = `#/trip/${trip.id}`;
        }
      });

      grid.appendChild(card);

      if (trip.coverMediaKey) {
        MediaStore.get(trip.coverMediaKey).then((blob) => {
          if (blob) {
            const url = URL.createObjectURL(blob);
            homeObjectUrls.push(url);
            const coverEl = document.getElementById(`cover-${trip.id}`);
            if (coverEl && !coverEl.querySelector('.trip-cover-img')) {
              const img = document.createElement('img');
              img.src = url;
              img.alt = trip.name || 'Trip cover';
              img.className = 'trip-cover-img';
              coverEl.appendChild(img);
              coverEl.querySelector('.trip-cover-placeholder')?.remove();
            }
          }
        });
      }
    });

    target.querySelectorAll('.btn-edit-trip').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-id');
        openTripModal(TripStore.getById(id));
      });
    });

    target.querySelectorAll('.btn-delete-trip').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.getAttribute('data-id');
        const pass = prompt('Vui lòng nhập mật khẩu để xóa chuyến đi này:');
        if (pass === '2503') {
          showConfirm({
            message: 'Bạn có chắc chắn muốn xóa chuyến đi này?',
            onConfirm: async () => {
              await TripStore.delete(id);
              await MediaStore.deleteByPrefix('blob_' + id);
              renderHome(container, { forceFullRender: true });
              showToast('Đã xóa chuyến đi');
            }
          });
        } else if (pass !== null) {
          showToast('Mật khẩu không đúng!', 'error');
        }
      });
    });
  }

  function renderMapsTab(target) {
    const categories = [
      { label: '🍜 Quán ăn', keyword: 'Quán ăn' },
      { label: '☕ Cà phê', keyword: 'Cà phê' },
      { label: '🥢 Đặc sản', keyword: 'Đặc sản' },
      { label: '🎡 Vui chơi', keyword: 'Vui chơi' },
      { label: '📍 Quanh đây', keyword: 'Quanh đây' }
    ];

    const tripDests = [];
    const seenDest = new Set();
    sortTripsFarthestFirst(trips).forEach((t) => {
      const dest = (t.destination || '').trim();
      if (dest && !seenDest.has(dest.toLowerCase())) {
        seenDest.add(dest.toLowerCase());
        tripDests.push(dest);
      }
    });

    target.innerHTML = `
      <div class="maps-hub">
        <div class="maps-hero-card slide-up">
          <div class="maps-hero-left">
            <div class="maps-radar-icon" aria-hidden="true">
              <span class="radar-ring"></span>
              <span class="radar-ring radar-ring-2"></span>
              <span class="radar-core">🗺️</span>
            </div>
            <div>
              <div class="maps-eyebrow">FOOD MAP · SOLBIA'S MAPS</div>
              <h2 class="maps-hero-title">Bản Đồ Quán Ngon & Điểm Hẹn</h2>
              <p class="maps-hero-desc">Nơi lưu giữ tất cả tọa độ quán ăn ngon, góc cà phê quen và địa điểm hẹn hò của hai đứa.</p>
            </div>
          </div>

          <div class="maps-hero-actions">
            <a href="${FOOD_MAP_URL}" target="_blank" rel="noopener noreferrer" class="btn btn-primary">
              🚀 Mở Food Map ↗
            </a>
            <button class="btn btn-secondary" id="btn-expand-map">
              ${isMapExpanded ? '🗗 Thu gọn khung' : '⛶ Toàn màn hình'}
            </button>
          </div>
        </div>

        <div class="maps-quick-strip slide-up" style="animation-delay: 0.06s;">
          <span class="maps-strip-label">Gợi ý khám phá:</span>
          ${categories
            .map(
              (c) =>
                `<button class="maps-chip" data-keyword="${escapeHtml(c.keyword)}">${c.label}</button>`
            )
            .join('')}
          ${tripDests
            .slice(0, 5)
            .map(
              (dest) =>
                `<button class="maps-chip maps-chip-dest" data-keyword="${escapeHtml(dest)}">📍 ${escapeHtml(dest)}</button>`
            )
            .join('')}
        </div>

        <div class="maps-frame-card fade-in ${isMapExpanded ? 'is-expanded' : ''}" id="food-map-frame-card">
          <div class="maps-frame-toolbar">
            <div class="maps-window-dots" aria-hidden="true">
              <span></span><span></span><span></span>
            </div>
            <div class="maps-url-pill" title="${FOOD_MAP_URL}">
              <span class="maps-live-indicator"></span>
              <span>voanhkhoa2507.github.io/food-map</span>
            </div>
            <div class="maps-toolbar-actions">
              <button class="btn btn-sm btn-secondary" id="btn-reload-map" title="Tải lại bản đồ">🔄 Tải lại</button>
              <button class="btn btn-sm btn-secondary" id="btn-toggle-map-expand">${isMapExpanded ? '✕ Đóng rộng' : '⛶ Mở rộng'}</button>
              <a href="${FOOD_MAP_URL}" target="_blank" rel="noopener noreferrer" class="btn btn-sm btn-primary">↗ Mở riêng</a>
            </div>
          </div>

          <div class="maps-iframe-wrap">
            <div class="maps-skeleton" id="maps-skeleton">
              <div class="maps-skeleton-pulse">🗺️ Đang tải bản đồ quán ăn...</div>
            </div>
            <iframe
              id="food-map-iframe"
              src="${FOOD_MAP_URL}"
              title="Food Map - Bản đồ quán ăn Lynsey & Vak"
              allow="geolocation; clipboard-write"
              loading="lazy"
            ></iframe>
          </div>
        </div>
      </div>
    `;

    const iframe = target.querySelector('#food-map-iframe');
    const skeleton = target.querySelector('#maps-skeleton');
    const frameCard = target.querySelector('#food-map-frame-card');
    const heroExpandBtn = target.querySelector('#btn-expand-map');
    const toolbarExpandBtn = target.querySelector('#btn-toggle-map-expand');

    const hideSkeleton = () => {
      if (skeleton) skeleton.classList.add('is-loaded');
    };

    iframe?.addEventListener('load', hideSkeleton);
    // Fallback hide after 5s in case load already fired or slow tiles
    setTimeout(hideSkeleton, 5000);

    const setExpanded = (nextVal) => {
      isMapExpanded = nextVal;
      frameCard?.classList.toggle('is-expanded', isMapExpanded);
      syncMapBodyLock();
      if (heroExpandBtn) {
        heroExpandBtn.textContent = isMapExpanded ? '🗗 Thu gọn khung' : '⛶ Toàn màn hình';
      }
      if (toolbarExpandBtn) {
        toolbarExpandBtn.textContent = isMapExpanded ? '✕ Đóng rộng' : '⛶ Mở rộng';
      }
    };

    heroExpandBtn?.addEventListener('click', () => setExpanded(!isMapExpanded));
    toolbarExpandBtn?.addEventListener('click', () => setExpanded(!isMapExpanded));

    mapEscListener = (e) => {
      if (e.key === 'Escape' && isMapExpanded) {
        setExpanded(false);
      }
    };
    window.addEventListener('keydown', mapEscListener);

    target.querySelector('#btn-reload-map')?.addEventListener('click', () => {
      if (skeleton) skeleton.classList.remove('is-loaded');
      if (iframe) iframe.src = FOOD_MAP_URL;
      showToast('Đang tải lại Food Map... 🗺️', 'info');
    });

    target.querySelectorAll('.maps-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const keyword = chip.getAttribute('data-keyword') || '';
        if (navigator.clipboard && keyword) {
          navigator.clipboard.writeText(keyword).catch(() => {});
        }
        showToast(`Đã chép "${keyword}" — dán vào ô tìm kiếm trên bản đồ nhé! 📍`);
        frameCard?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    });
  }

  // --- Modals ---

  function openSettingsModal() {
    const s = SettingsStore.get();
    showModal({
      title: '⚙️ Cài đặt Ngày Kỷ Niệm & Thông Tin',
      contentHTML: `
        <div class="form-group">
          <label class="form-label">Tiêu đề trang web</label>
          <input type="text" class="form-input" id="setting-title" value="${escapeHtml(s.coupleTitle || 'Lynsey & Vak 💕')}">
        </div>
        <div class="form-group">
          <label class="form-label">Ngày bắt đầu yêu / Kỷ niệm</label>
          <input type="date" class="form-input" id="setting-anni-date" value="${escapeHtml(s.anniversaryDate || '2024-01-01')}">
        </div>
        <div class="form-row">
          <div class="form-group" style="flex:1;">
            <label class="form-label">Tên Bạn</label>
            <input type="text" class="form-input" id="setting-user1" value="${escapeHtml(s.user1 || 'Vak')}">
          </div>
          <div class="form-group" style="flex:1;">
            <label class="form-label">Tên Người Yêu</label>
            <input type="text" class="form-input" id="setting-user2" value="${escapeHtml(s.user2 || 'Lynsey')}">
          </div>
        </div>
      `,
      onConfirm: async () => {
        const title = document.getElementById('setting-title').value;
        const anniDate = document.getElementById('setting-anni-date').value;
        const u1 = document.getElementById('setting-user1').value;
        const u2 = document.getElementById('setting-user2').value;

        s.coupleTitle = title;
        s.anniversaryDate = anniDate;
        s.user1 = u1;
        s.user2 = u2;

        await SettingsStore.save(s);
        hideModal();
        renderHome(container, { forceFullRender: true });
        showToast('Đã lưu thông tin cài đặt! 💕');
      }
    });
  }

  function openTripModal(existingTrip = null) {
    const isEdit = !!existingTrip;
    showModal({
      title: isEdit ? 'Sửa chuyến đi' : 'Thêm chuyến đi',
      contentHTML: `
        <div class="form-group">
          <label class="form-label">Tên chuyến đi</label>
          <input type="text" class="form-input" id="modal-trip-name" value="${escapeHtml(existingTrip ? existingTrip.name : '')}" placeholder="vd: Đà Lạt tháng 3">
        </div>
        <div class="form-group">
          <label class="form-label">Điểm đến</label>
          <input type="text" class="form-input" id="modal-trip-dest" value="${escapeHtml(existingTrip ? existingTrip.destination : '')}" placeholder="vd: Đà Nẵng - Huế">
        </div>
        <div class="form-row">
          <div class="form-group" style="flex:1;">
            <label class="form-label">Ngày bắt đầu</label>
            <input type="date" class="form-input" id="modal-trip-start" value="${escapeHtml(existingTrip ? existingTrip.startDate : '')}">
          </div>
          <div class="form-group" style="flex:1;">
            <label class="form-label">Ngày kết thúc</label>
            <input type="date" class="form-input" id="modal-trip-end" value="${escapeHtml(existingTrip ? existingTrip.endDate : '')}">
          </div>
        </div>
      `,
      onConfirm: async () => {
        const name = document.getElementById('modal-trip-name').value;
        const dest = document.getElementById('modal-trip-dest').value;
        const start = document.getElementById('modal-trip-start').value;
        const end = document.getElementById('modal-trip-end').value;

        if (!name.trim()) {
          showToast('Vui lòng nhập tên chuyến đi', 'error');
          return;
        }

        const trip = existingTrip || {
          id: 'trip_' + Date.now(),
          days: [],
          receipts: [],
          media: [],
          penalties: [
            { id: 'p1', label: '🖐️ Búng trán', count: 0 },
            { id: 'p2', label: '🔗 Trói tay', count: 0 },
            { id: 'p3', label: '🤔 K', count: 0 }
          ],
          note: ''
        };

        trip.name = name.trim();
        trip.destination = dest.trim();
        trip.startDate = start;
        trip.endDate = end;

        await TripStore.save(trip);
        hideModal();
        renderHome(container, { forceFullRender: true });
        showToast(isEdit ? 'Đã cập nhật chuyến đi' : 'Đã thêm chuyến đi mới');
      }
    });
  }
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T00:00:00`);
  return isNaN(d.getTime()) ? dateStr : d.toLocaleDateString('vi-VN');
}
