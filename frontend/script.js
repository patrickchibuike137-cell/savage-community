'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const authScreen = $('#authScreen');
const appScreen = $('#appScreen');
const authForm = $('#authForm');
const authMessage = $('#authMessage');
const registerFields = $('#registerFields');
const professionalFields = $('#professionalFields');
const sellerFields = $('#sellerFields');
const appMain = $('#appMain');
const toast = $('#toast');

let authMode = 'login';
let currentPage = 'home';
let renderVersion = 0;
let toastTimeout;
let token = localStorage.getItem('savageToken') || '';
let currentUser = null;
let myListings = { goods: [] };
let state = {
  goods: [],
  professionals: [],
  goodsFilters: { search: '', category: '', city: '', neighborhood: '' },
  serviceFilters: { search: '', city: '', neighborhood: '' },
};

$('#currentYear').textContent = new Date().getFullYear();

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function firstInitial(value) {
  const cleaned = String(value || 'S').trim();
  return escapeHtml((cleaned[0] || 'S').toUpperCase());
}

function locationLabel(location = {}) {
  return [location.neighborhood, location.city, location.region]
    .filter((part) => typeof part === 'string' && part.trim())
    .filter((part, index, all) => all.findIndex((other) => other.toLowerCase() === part.toLowerCase()) === index)
    .join(', ') || 'Location not provided';
}

function phoneHref(phone) {
  return `tel:${String(phone || '').replace(/[^\d+]/g, '')}`;
}

function formatPrice(price) {
  const number = Number(price);
  try {
    return new Intl.NumberFormat('fr-CM', {
      style: 'currency', currency: 'XAF', maximumFractionDigits: 0,
    }).format(Number.isFinite(number) ? number : 0);
  } catch {
    return `${(Number.isFinite(number) ? number : 0).toLocaleString()} FCFA`;
  }
}

function showToast(message, type = 'success') {
  toast.textContent = message;
  toast.className = `toast visible ${type}`;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => { toast.className = 'toast'; }, 3600);
}

async function api(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  let body = options.body;
  if (body instanceof FormData) {
    // Let the browser set the multipart boundary for uploaded product photos.
  } else if (body !== undefined && body !== null && typeof body !== 'string') {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  if (token && options.auth !== false) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(url, { ...options, headers, body });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && token && !url.includes('/api/auth/')) {
      signOut(false);
    }
    throw new Error(data.error || `Request failed (${response.status}).`);
  }
  return data;
}

function setAuthMessage(message = '', type = '') {
  authMessage.textContent = message;
  authMessage.className = `auth-message ${type}`.trim();
}

function selectedAuthRoles() {
  return $$('input[name="roles"]:checked', authForm).map((input) => input.value);
}

function syncAuthRoleFields() {
  const roles = selectedAuthRoles();
  const isProfessional = roles.includes('professional');
  const isSeller = roles.includes('seller');
  professionalFields.hidden = !isProfessional;
  sellerFields.hidden = !isSeller;
  $('#profession').required = authMode === 'register' && isProfessional;
  $('#fullName').required = authMode === 'register';
  $('#phone').required = authMode === 'register';
  $('#region').required = authMode === 'register';
  $('#city').required = authMode === 'register';
}

function setAuthMode(mode) {
  authMode = mode === 'register' ? 'register' : 'login';
  const isRegister = authMode === 'register';
  registerFields.hidden = !isRegister;
  $('#loginTab').classList.toggle('active', !isRegister);
  $('#registerTab').classList.toggle('active', isRegister);
  $('#loginTab').setAttribute('aria-selected', String(!isRegister));
  $('#registerTab').setAttribute('aria-selected', String(isRegister));
  $('#authTitle').textContent = isRegister ? 'Create your Savage account.' : 'Your next connection starts here.';
  $('#authSubmit').innerHTML = isRegister ? 'Create my account <span>→</span>' : 'Log in to Savage <span>→</span>';
  $('#password').autocomplete = isRegister ? 'new-password' : 'current-password';
  $('#passwordHint').textContent = isRegister
    ? 'Use at least 8 characters. Keep your password private.'
    : 'Use your registered email and password to continue.';
  setAuthMessage();
  syncAuthRoleFields();
}

function setHeaderUser() {
  if (!currentUser) return;
  $('#headerAvatar').textContent = firstInitial(currentUser.fullName);
  $('#headerUserName').textContent = currentUser.fullName;
  $('#headerUserName').title = currentUser.fullName;
}

async function loadCollections() {
  const results = await Promise.allSettled([
    api('/api/goods', { auth: false }),
    api('/api/professionals', { auth: false }),
  ]);
  if (results[0].status === 'fulfilled') state.goods = results[0].value.goods || [];
  if (results[1].status === 'fulfilled') state.professionals = results[1].value.professionals || [];
  const firstFailure = results.find((result) => result.status === 'rejected');
  if (firstFailure) showToast(firstFailure.reason.message || 'Some listings could not be loaded.', 'error');
}

async function enterApp() {
  authScreen.hidden = true;
  appScreen.hidden = false;
  setHeaderUser();
  await renderPage('home');
}

function showAuth() {
  appScreen.hidden = true;
  authScreen.hidden = false;
  setAuthMode('login');
}

function signOut(notify = true) {
  token = '';
  currentUser = null;
  localStorage.removeItem('savageToken');
  authForm.reset();
  const consumerCheckbox = $('input[name="roles"][value="consumer"]', authForm);
  if (consumerCheckbox) consumerCheckbox.checked = true;
  showAuth();
  if (notify) setAuthMessage('You have logged out safely.', 'success');
}

function emptyState(title, description, icon = '✦') {
  return `<div class="empty-state"><span class="empty-state-icon">${icon}</span><h3>${escapeHtml(title)}</h3><p>${escapeHtml(description)}</p></div>`;
}

function goodsIcon(category) {
  const icons = {
    'Electronics': '⌘', 'Phones & Computers': '▣', 'Fashion': '◇',
    'Home & Furniture': '⌂', 'Food & Groceries': '✿',
    'Beauty & Personal Care': '✧', 'Vehicles & Parts': '⚙', Other: '▧',
  };
  return icons[category] || '▧';
}

function goodsCard(good) {
  const photos = Array.isArray(good.imageUrls) && good.imageUrls.length
    ? good.imageUrls
    : (good.imageUrl ? [good.imageUrl] : []);
  const image = photos.length
    ? `<div class="listing-photo-gallery"><div class="listing-image"><img src="${escapeHtml(photos[0])}" alt="${escapeHtml(good.title)}" loading="lazy"></div>${photos.length > 1 ? `<div class="listing-thumbnails">${photos.slice(1, 5).map((photo, index) => `<img src="${escapeHtml(photo)}" alt="${escapeHtml(good.title)} photo ${index + 2}" loading="lazy">`).join('')}</div>` : ''}</div>`
    : `<div class="listing-image listing-image-empty" aria-hidden="true">${goodsIcon(good.category)}</div>`;
  const description = good.description || 'Contact the seller for more product information.';
  return `<article class="listing-card">
    ${image}
    <div class="listing-body">
      <div class="listing-topline"><span class="tag">${escapeHtml(good.category)}</span></div>
      <h3 class="listing-title">${escapeHtml(good.title)}</h3>
      <p class="listing-description">${escapeHtml(description)}</p>
      <div class="listing-location"><span>⌖</span><span>${escapeHtml(locationLabel(good.location))}</span></div>
      <div class="listing-divider"></div>
      <div class="listing-footer">
        <div class="listing-price"><small>PRICE</small>${escapeHtml(formatPrice(good.price))}</div>
        <a class="mini-button" href="${escapeHtml(phoneHref(good.sellerPhone))}">Contact seller ↗</a>
      </div>
      <div class="listing-location"><span>♙</span><span>${escapeHtml(good.sellerName || 'Community seller')}</span></div>
    </div>
  </article>`;
}
function professionalCard(person) {
  const profession = person.profession || 'Local professional';
  return `<article class="professional-card">
    <div class="professional-top">
      <span class="professional-avatar">${firstInitial(person.fullName)}</span>
      <div><h3>${escapeHtml(person.fullName)}</h3><p>${escapeHtml(profession)}</p></div>
    </div>
    <p class="professional-bio">${escapeHtml(person.professionalBio || 'Contact this professional to discuss your needs, availability, and service details.')}</p>
    <div class="listing-location"><span>⌖</span><span>${escapeHtml(locationLabel(person.location))}</span></div>
    <div class="listing-divider"></div>
    <div class="listing-footer"><span class="tag green">Professional</span><a class="mini-button" href="${escapeHtml(phoneHref(person.phone))}">Call / Contact ↗</a></div>
  </article>`;
}

function renderHome() {
  const goodsCount = state.goods.length;
  const professionalCount = state.professionals.length;
  const goodPreview = state.goods.slice(0, 3);
  const professionalPreview = state.professionals.slice(0, 3);
  appMain.innerHTML = `
    <section class="dashboard-hero">
      <div>
        <div class="page-overline">YOUR COMMUNITY, ALL IN ONE PLACE</div>
        <h1>Welcome back,<br><span>${escapeHtml((currentUser?.fullName || 'member').trim().split(/\s+/)[0])}.</span></h1>
        <p>Find what you need, let people discover what you offer, and build real connections around your location. Your next customer or service could be just around the corner.</p>
        <div class="hero-actions"><button class="button button-orange" type="button" data-page="services">Find a professional <span>→</span></button><button class="button button-light" type="button" data-page="goods">Explore goods <span>↗</span></button></div>
      </div>
      <aside class="hero-side-panel">
        <div class="side-title">Make Savage work for you</div>
        <div class="side-metric"><span class="metric-icon">⌖</span><div><strong>Search nearby</strong><small>Use your city and neighbourhood</small></div></div>
        <div class="side-metric"><span class="metric-icon">↗</span><div><strong>Show what you do</strong><small>Publish services or products</small></div></div>
      </aside>
    </section>

    <section class="stats-grid" aria-label="Community listing totals">
      <div class="stat-card"><span class="stat-icon">▧</span><div><strong>${goodsCount}</strong><small>Products listed</small></div></div>
      <div class="stat-card"><span class="stat-icon">✳</span><div><strong>${professionalCount}</strong><small>Professional profiles</small></div></div>
    </section>

    <section class="content-section">
      <div class="section-heading"><div><h2>Explore the community</h2><p>Choose where you want to start.</p></div></div>
      <div class="category-grid">
        <button class="category-tile" data-page="services" type="button"><span class="category-symbol">✳</span><span><strong>Find a professional</strong><small>Skills and services near you</small></span></button>
        <button class="category-tile" data-page="goods" type="button" data-category="Phones & Computers"><span class="category-symbol">▣</span><span><strong>Phones & electronics</strong><small>Explore listed products</small></span></button>
        <button class="category-tile" data-page="goods" type="button" data-category="Fashion"><span class="category-symbol">◇</span><span><strong>Fashion & lifestyle</strong><small>Discover local sellers</small></span></button>
      </div>
    </section>

    <section class="content-section">
      <div class="section-heading"><div><h2>Recently listed goods</h2><p>Products shared by community sellers.</p></div><button class="text-button" type="button" data-page="goods">Browse all goods →</button></div>
      ${goodPreview.length ? `<div class="card-grid">${goodPreview.map(goodsCard).join('')}</div>` : emptyState('No products have been posted yet', 'When a community seller publishes a product, it will appear here. You can be among the first to list an item.', '▧')}
    </section>

    <section class="content-section">
      <div class="section-heading"><div><h2>Meet local professionals</h2><p>Discover people who offer services in their area.</p></div><button class="text-button" type="button" data-page="services">Explore services →</button></div>
      ${professionalPreview.length ? `<div class="card-grid">${professionalPreview.map(professionalCard).join('')}</div>` : emptyState('Your local services directory is ready', 'Professionals will appear here after they create an account and publish their profession and location.', '✳')}
    </section>`;
}

function includesText(value, query) {
  return String(value || '').toLowerCase().includes(String(query || '').trim().toLowerCase());
}

function filteredGoods() {
  const filter = state.goodsFilters;
  return state.goods.filter((good) => {
    const searchable = [good.title, good.category, good.description, good.sellerName,
      good.location?.city, good.location?.region, good.location?.neighborhood].join(' ');
    return includesText(searchable, filter.search)
      && (!filter.category || good.category === filter.category)
      && includesText(good.location?.city, filter.city)
      && includesText(good.location?.neighborhood, filter.neighborhood);
  });
}

function renderGoods() {
  const results = filteredGoods();
  const filter = state.goodsFilters;
  const categories = ['Electronics', 'Phones & Computers', 'Fashion', 'Home & Furniture', 'Food & Groceries', 'Beauty & Personal Care', 'Vehicles & Parts', 'Other'];
  appMain.innerHTML = `
    <div class="page-heading-row"><div><div class="page-overline">THE LOCAL MARKETPLACE</div><h1 class="page-title">Goods worth discovering.</h1><p class="page-description">Explore products shared by sellers in your community. Search by item and narrow the results to your city or neighbourhood.</p></div><button class="button button-primary" data-page="profile" type="button">＋ Post a product</button></div>
    <form class="filter-bar" id="goodsFilterForm">
      <label class="filter-control"><span>Search products</span><input name="search" value="${escapeHtml(filter.search)}" placeholder="Product, brand, keyword..."></label>
      <label class="filter-control"><span>Category</span><select name="category"><option value="">All categories</option>${categories.map((category) => `<option value="${escapeHtml(category)}" ${filter.category === category ? 'selected' : ''}>${escapeHtml(category)}</option>`).join('')}</select></label>
      <label class="filter-control"><span>City / town</span><input name="city" value="${escapeHtml(filter.city)}" placeholder="e.g. Douala"></label>
      <button class="button button-primary" type="submit">Search ↗</button>
      <label class="filter-control"><span>Neighbourhood</span><input name="neighborhood" value="${escapeHtml(filter.neighborhood)}" placeholder="e.g. Bonamoussadi"></label>
      <button class="button button-light" type="button" data-reset-filters="goods">Clear filters</button>
    </form>
    <div class="section-heading"><div><h2>Products in the community</h2><p>${results.length} ${results.length === 1 ? 'result' : 'results'} found</p></div></div>
    ${results.length ? `<div class="card-grid">${results.map(goodsCard).join('')}</div>` : emptyState('No matching products yet', 'Try a different keyword or location. Sellers can publish their products from the Profile section.', '▧')}`;
}

function filteredProfessionals() {
  const filter = state.serviceFilters;
  return state.professionals.filter((person) => {
    const searchable = [person.fullName, person.profession, person.professionalBio,
      person.location?.city, person.location?.region, person.location?.neighborhood].join(' ');
    return includesText(searchable, filter.search)
      && includesText(person.location?.city, filter.city)
      && includesText(person.location?.neighborhood, filter.neighborhood);
  });
}

function renderServices() {
  const results = filteredProfessionals();
  const filter = state.serviceFilters;
  appMain.innerHTML = `
    <div class="page-heading-row"><div><div class="page-overline">PEOPLE WITH SKILLS</div><h1 class="page-title">Find a service near you.</h1><p class="page-description">Search by profession, name, city, or neighbourhood. Contact the professional directly to agree on the work and details.</p></div><button class="button button-primary" data-page="profile" type="button">＋ Add my service</button></div>
    <form class="filter-bar" id="serviceFilterForm">
      <label class="filter-control"><span>Profession or name</span><input name="search" value="${escapeHtml(filter.search)}" placeholder="Electrician, mechanic, tutor..."></label>
      <label class="filter-control"><span>City / town</span><input name="city" value="${escapeHtml(filter.city)}" placeholder="e.g. Douala"></label>
      <label class="filter-control"><span>Neighbourhood</span><input name="neighborhood" value="${escapeHtml(filter.neighborhood)}" placeholder="e.g. Bonapriso"></label>
      <button class="button button-primary" type="submit">Find services ↗</button>
    </form>
    <div class="section-heading"><div><h2>Professional directory</h2><p>${results.length} ${results.length === 1 ? 'professional' : 'professionals'} found</p></div></div>
    ${results.length ? `<div class="card-grid">${results.map(professionalCard).join('')}</div>` : emptyState('No professionals match this search yet', 'Try another profession or nearby location. Professionals appear here when they register with the Professional role.', '✳')}`;
}

function roleCheckbox(value, label) {
  const checked = currentUser.roles.includes(value) ? 'checked' : '';
  return `<label><input type="checkbox" name="profileRoles" value="${value}" ${checked}> ${label}</label>`;
}

function syncProfileRoleFields() {
  const roles = $$('input[name="profileRoles"]:checked', appMain).map((input) => input.value);
  const professionalPanel = $('#profileProfessionalFields', appMain);
  const sellerPanel = $('#profileSellerFields', appMain);
  if (professionalPanel) professionalPanel.hidden = !roles.includes('professional');
  if (sellerPanel) sellerPanel.hidden = !roles.includes('seller');
  const professionInput = $('#profileProfession', appMain);
  if (professionInput) professionInput.required = roles.includes('professional');
}

function ownListingRows() {
  const goods = myListings.goods || [];
  const goodRows = goods.map((good) => `<div class="my-listing-row"><div><h4>${escapeHtml(good.title)}</h4><p>${escapeHtml(good.category)} · ${escapeHtml(formatPrice(good.price))} · ${escapeHtml(locationLabel(good.location))}</p></div><button class="delete-button" type="button" data-delete-type="goods" data-delete-id="${escapeHtml(good.id)}">Remove</button></div>`);
  if (!goodRows.length) return emptyState('Your posts will appear here', 'Publish a product to manage or remove it here.', '▧');
  return goodRows.join('');
}

function renderProfile() {
  const location = currentUser.location || {};
  const isSeller = currentUser.roles.includes('seller');
  const regions = ['Adamawa', 'Centre', 'East', 'Far North', 'Littoral', 'North', 'Northwest', 'South', 'Southwest', 'West', 'Other'];
  const roleBadges = currentUser.roles.map((role) => `<span class="account-badge">${escapeHtml(role === 'consumer' ? 'Consumer' : role === 'professional' ? 'Professional' : 'Seller')}</span>`).join('');
  appMain.innerHTML = `
    <div class="page-heading-row"><div><div class="page-overline">YOUR SAVAGE SPACE</div><h1 class="page-title">Your profile. Your platform.</h1><p class="page-description">Manage your account, choose your roles, post products, and update your professional profile. Your services and goods are connected to your saved location.</p></div></div>
    <div class="profile-layout">
      <div class="profile-column">
        <section class="panel">
          <h2>Account details</h2><p class="panel-subtitle">Keep your name, contact number, and location up to date.</p>
          <div>${roleBadges}</div>
          <form id="profileForm">
            <label class="field"><span>Full name</span><input name="fullName" value="${escapeHtml(currentUser.fullName)}" required maxlength="100"></label>
            <label class="field"><span>Email address</span><input value="${escapeHtml(currentUser.email)}" readonly aria-readonly="true"><span class="field-hint">Email changes are not available in this starter version.</span></label>
            <label class="field"><span>Phone number</span><input name="phone" value="${escapeHtml(currentUser.phone)}" required></label>
            <div class="field-grid two-columns">
              <label class="field"><span>Region</span><select name="region" required><option value="">Choose region</option>${regions.map((region) => `<option ${location.region === region ? 'selected' : ''}>${escapeHtml(region)}</option>`).join('')}</select></label>
              <label class="field"><span>City / town</span><input name="city" value="${escapeHtml(location.city || '')}" required></label>
            </div>
            <label class="field"><span>Neighbourhood</span><input name="neighborhood" value="${escapeHtml(location.neighborhood || '')}" placeholder="Optional"></label>
            <div class="field"><span>My roles</span><div class="role-settings">${roleCheckbox('consumer', 'Consumer')}${roleCheckbox('professional', 'Professional')}${roleCheckbox('seller', 'Seller')}</div><p class="role-hint">Select any combination. Your professional profile is shown in Services; products you post are shown in Goods.</p></div>
            <div class="role-extra" id="profileProfessionalFields" hidden>
              <label class="field"><span>Profession</span><input id="profileProfession" name="profession" value="${escapeHtml(currentUser.profession || '')}" placeholder="e.g. Electrician, mechanic, developer"></label>
              <label class="field"><span>About your service</span><textarea name="professionalBio" rows="3" placeholder="Experience, services, and areas you cover.">${escapeHtml(currentUser.professionalBio || '')}</textarea></label>
            </div>
            <div class="role-extra" id="profileSellerFields" hidden>
              <label class="field"><span>Business or shop name</span><input name="storeName" value="${escapeHtml(currentUser.storeName || '')}" placeholder="Optional"></label>
            </div>
            <div class="panel-actions"><button class="button button-primary" type="submit">Save profile changes →</button></div>
          </form>
        </section>
        <section class="panel"><h2>My listings</h2><p class="panel-subtitle">Only you can remove your product posts from this list.</p><div id="myListingsContent">${ownListingRows()}</div></section>
      </div>
      <div class="profile-column">
        ${isSeller ? `
        <section class="panel"><h2>Post a product</h2><p class="panel-subtitle">Add an item for sale. It becomes visible in the Goods section after you publish it.</p>
          <form id="goodsPostForm">
            <label class="field"><span>Product name</span><input name="title" required maxlength="100" placeholder="e.g. Laptop, table, phone"></label>
            <div class="field-grid two-columns">
              <label class="field"><span>Category</span><select name="category" required><option value="">Choose category</option>${['Electronics', 'Phones & Computers', 'Fashion', 'Home & Furniture', 'Food & Groceries', 'Beauty & Personal Care', 'Vehicles & Parts', 'Other'].map((category) => `<option>${escapeHtml(category)}</option>`).join('')}</select></label>
              <label class="field"><span>Price (FCFA)</span><input name="price" type="number" min="0" max="1000000000" step="1" required placeholder="e.g. 75000"></label>
            </div>
            <label class="field"><span>Description</span><textarea name="description" rows="3" maxlength="2000" placeholder="Condition, features, size, delivery details..."></textarea></label>
            <label class="field"><span>Product photos <em>Optional · Up to 5 images</em></span><input id="productImages" name="images" type="file" accept="image/jpeg,image/png,image/webp" multiple><span class="field-hint">Choose photos from your device. JPG, PNG, or WebP; maximum 3 MB per photo.</span></label>
            <div id="productImagePreview" class="product-image-preview" aria-live="polite"></div>
            <div class="field-grid two-columns"><label class="field"><span>Region</span><input name="region" value="${escapeHtml(location.region || '')}" required></label><label class="field"><span>City / town</span><input name="city" value="${escapeHtml(location.city || '')}" required></label></div>
            <label class="field"><span>Neighbourhood</span><input name="neighborhood" value="${escapeHtml(location.neighborhood || '')}" placeholder="Optional"></label>
            <div class="panel-actions"><button class="button button-orange" type="submit">Publish product →</button></div>
          </form>
        </section>` : `
        <section class="panel"><h2>Start selling on Savage</h2><p class="panel-subtitle">Enable the Seller role in Account details, save your profile, and this section will let you publish products.</p><button class="button button-light" type="button" data-scroll-profile>Choose my roles ↗</button></section>`}

      </div>
    </div>`;
  syncProfileRoleFields();
}


function renderMembership() {
  appMain.innerHTML = `
    <div class="page-heading-row"><div><div class="page-overline">GROW YOUR VISIBILITY</div><h1 class="page-title">Savage membership.</h1><p class="page-description">A membership option designed for professionals who want more visibility for the services they offer.</p></div></div>
    <section class="membership-banner"><span class="membership-status">FIRST MONTH FREE</span><h2>Give your professional profile a stronger start.</h2><p>Your first month of professional membership is free. After the trial, a monthly membership may be offered with extra visibility features. Membership does not guarantee customers, jobs or income.</p></section>
    <div class="membership-grid"><article class="membership-card"><h3>What membership is for</h3><p>Help your professional profile stand out and make it easier for people to discover the services you provide.</p><ul><li>Professional profile visibility</li><li>Local discovery by location</li><li>Manage your service details from Profile</li></ul></article><article class="membership-card"><h3>Payment methods planned</h3><p>When merchant payment integration is approved, membership payments will support:</p><div class="payment-methods"><span>MTN Mobile Money</span><span>Orange Money</span></div><div class="notice-box"><strong>Payments are not active yet.</strong> This version does not collect money or activate a paid membership. Live payments require approved merchant accounts and secure provider verification.</div></article></div>`;
}
function renderHelp() {
  appMain.innerHTML = `<div class="page-heading-row"><div><div class="page-overline">SAVAGE GUIDE</div><h1 class="page-title">Help centre.</h1><p class="page-description">Simple instructions for using the community.</p></div></div>
  <div class="help-grid"><article class="help-card"><h3>1. Find products</h3><ol><li>Open Goods.</li><li>Search by product name or category.</li><li>Filter by city or neighbourhood.</li><li>Open the seller contact option to ask questions.</li></ol></article><article class="help-card"><h3>2. Find a professional</h3><ol><li>Open Services.</li><li>Search by profession, name or location.</li><li>Read the professional description.</li><li>Contact them to agree on availability, price and details.</li></ol></article><article class="help-card"><h3>3. Sell a product</h3><ol><li>Open Profile and enable the Seller role.</li><li>Save your profile.</li><li>Use Post a product to add a title, category, price and description.</li><li>Select up to five JPG, PNG or WebP photos from your device.</li><li>Publish and check your listing under Goods.</li></ol></article><article class="help-card"><h3>4. Advertise a service</h3><ol><li>Open Profile and enable the Professional role.</li><li>Enter your profession and describe your services.</li><li>Save your profile.</li><li>Your profile will appear in the Services directory.</li></ol></article><article class="help-card"><h3>5. Keep your account safe</h3><ul><li>Use a unique password and do not share it.</li><li>Share only contact details you are comfortable making public.</li><li>Meet sellers or service providers safely and verify details before paying.</li><li>Report suspicious activity to the platform owner when support is available.</li></ul></article><article class="help-card"><h3>6. Membership and payments</h3><p>The first month of professional membership is free. MTN Mobile Money and Orange Money are planned, but payment collection is not enabled in this build. Never send money to a personal number claiming to activate Savage membership.</p></article></div>`;
}

async function renderPage(page) {
  const allowedPages = new Set(['home', 'goods', 'services', 'profile', 'membership', 'help']);
  currentPage = allowedPages.has(page) ? page : 'home';
  const thisRender = ++renderVersion;
  $$('.nav-link').forEach((button) => button.classList.toggle('active', button.dataset.page === currentPage));
  appMain.innerHTML = '<div class="loading-note">Loading your community…</div>';
  await loadCollections();
  if (thisRender !== renderVersion) return;

  if (currentPage === 'home') renderHome();
  if (currentPage === 'goods') renderGoods();
  if (currentPage === 'services') renderServices();
  if (currentPage === 'membership') renderMembership();
  if (currentPage === 'help') renderHelp();
  if (currentPage === 'profile') {
    try {
      myListings = await api('/api/my/listings');
    } catch (error) {
      showToast(error.message, 'error');
      myListings = { goods: [] };
    }
    if (thisRender !== renderVersion || !currentUser) return;
    renderProfile();
  }
}

// Switch between the public login and sign-up forms.
document.addEventListener('click', async (event) => {
  const authModeButton = event.target.closest('[data-auth-mode]');
  if (authModeButton) {
    setAuthMode(authModeButton.dataset.authMode);
    return;
  }

  const pageButton = event.target.closest('[data-page]');
  if (pageButton && currentUser) {
    event.preventDefault();
    if (pageButton.dataset.category) {
      state.goodsFilters.category = pageButton.dataset.category;
      state.goodsFilters.search = '';
      state.goodsFilters.city = '';
      state.goodsFilters.neighborhood = '';
    }
    await renderPage(pageButton.dataset.page);
    appMain.focus({ preventScroll: true });
    return;
  }

  const resetButton = event.target.closest('[data-reset-filters]');
  if (resetButton) {
    if (resetButton.dataset.resetFilters === 'goods') state.goodsFilters = { search: '', category: '', city: '', neighborhood: '' };
    await renderPage(currentPage);
    return;
  }

  if (event.target.closest('[data-scroll-profile]')) {
    $('#profileForm', appMain)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }

  const deleteButton = event.target.closest('[data-delete-type]');
  if (deleteButton) {
    const type = deleteButton.dataset.deleteType;
    const id = deleteButton.dataset.deleteId;
    const typeLabel = 'product';
    if (type !== 'goods' || !id) return;
    if (!window.confirm(`Remove this ${typeLabel} from Savage Community?`)) return;
    try {
      await api(`/api/${type}/${encodeURIComponent(id)}`, { method: 'DELETE' });
      showToast('Product removed.', 'success');
      await renderPage('profile');
    } catch (error) {
      showToast(error.message, 'error');
    }
  }
});

// The sign-up form supports consumers, professionals, sellers, and any combination.
$$('input[name="roles"]', authForm).forEach((checkbox) => checkbox.addEventListener('change', syncAuthRoleFields));

$('#logoutButton').addEventListener('click', () => signOut(true));

authForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  setAuthMessage();
  const submitButton = $('#authSubmit');
  const originalButtonText = submitButton.innerHTML;
  submitButton.disabled = true;
  submitButton.textContent = authMode === 'register' ? 'Creating account…' : 'Logging in…';
  try {
    let result;
    if (authMode === 'register') {
      const roles = selectedAuthRoles();
      result = await api('/api/auth/register', {
        method: 'POST',
        auth: false,
        body: {
          fullName: $('#fullName').value,
          phone: $('#phone').value,
          email: $('#email').value,
          password: $('#password').value,
          roles,
          profession: $('#profession').value,
          professionalBio: $('#professionalBio').value,
          storeName: $('#storeName').value,
          location: {
            region: $('#region').value,
            city: $('#city').value,
            neighborhood: $('#neighborhood').value,
          },
        },
      });
    } else {
      result = await api('/api/auth/login', {
        method: 'POST', auth: false,
        body: { email: $('#email').value, password: $('#password').value },
      });
    }
    token = result.token;
    currentUser = result.user;
    localStorage.setItem('savageToken', token);
    setHeaderUser();
    await enterApp();
  } catch (error) {
    setAuthMessage(error.message || 'Could not complete that request. Check your details and try again.', 'error');
  } finally {
    submitButton.disabled = false;
    submitButton.innerHTML = originalButtonText;
  }
});

appMain.addEventListener('change', (event) => {
  if (event.target.matches('input[name="profileRoles"]')) syncProfileRoleFields();

  if (event.target.matches('#productImages')) {
    const input = event.target;
    const preview = $('#productImagePreview', appMain);
    if (!preview) return;
    preview.innerHTML = '';
    const files = [...(input.files || [])];
    if (files.length > 5) {
      input.value = '';
      showToast('Choose no more than 5 product photos.', 'error');
      return;
    }
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
    const tooLarge = files.find((file) => file.size > 3 * 1024 * 1024);
    const invalid = files.find((file) => !allowed.has(file.type));
    if (tooLarge || invalid) {
      input.value = '';
      showToast(tooLarge ? 'Each photo must be 3 MB or smaller.' : 'Use JPG, PNG, or WebP image files.', 'error');
      return;
    }
    preview.innerHTML = files.map((file) => `<div class="product-preview-item"><img src="${URL.createObjectURL(file)}" alt="Selected product photo"><span>${escapeHtml(file.name)}</span></div>`).join('');
  }
});

appMain.addEventListener('submit', async (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  event.preventDefault();

  if (form.id === 'goodsFilterForm') {
    const data = new FormData(form);
    state.goodsFilters = {
      search: String(data.get('search') || '').trim(),
      category: String(data.get('category') || ''),
      city: String(data.get('city') || '').trim(),
      neighborhood: String(data.get('neighborhood') || '').trim(),
    };
    renderGoods();
    return;
  }

  if (form.id === 'serviceFilterForm') {
    const data = new FormData(form);
    state.serviceFilters = {
      search: String(data.get('search') || '').trim(),
      city: String(data.get('city') || '').trim(),
      neighborhood: String(data.get('neighborhood') || '').trim(),
    };
    renderServices();
    return;
  }


  if (form.id === 'profileForm') {
    const data = new FormData(form);
    const roles = $$('input[name="profileRoles"]:checked', form).map((input) => input.value);
    try {
      const result = await api('/api/me', {
        method: 'PATCH',
        body: {
          fullName: data.get('fullName'),
          phone: data.get('phone'),
          location: { region: data.get('region'), city: data.get('city'), neighborhood: data.get('neighborhood') },
          roles,
          profession: data.get('profession') || '',
          professionalBio: data.get('professionalBio') || '',
          storeName: data.get('storeName') || '',
        },
      });
      currentUser = result.user;
      setHeaderUser();
      showToast('Your profile has been updated.', 'success');
      await renderPage('profile');
    } catch (error) {
      showToast(error.message, 'error');
    }
    return;
  }

  if (form.id === 'goodsPostForm') {
    const fields = new FormData(form);
    const body = new FormData();
    body.append('title', String(fields.get('title') || ''));
    body.append('category', String(fields.get('category') || ''));
    body.append('price', String(fields.get('price') || ''));
    body.append('description', String(fields.get('description') || ''));
    body.append('location', JSON.stringify({
      region: fields.get('region'),
      city: fields.get('city'),
      neighborhood: fields.get('neighborhood'),
    }));
    for (const file of fields.getAll('images')) {
      if (file instanceof File && file.size > 0) body.append('images', file);
    }

    const submitButton = $('button[type="submit"]', form);
    const originalButtonText = submitButton?.textContent || 'Publish product →';
    if (submitButton) { submitButton.disabled = true; submitButton.textContent = 'Publishing product…'; }
    try {
      await api('/api/goods', { method: 'POST', body });
      state.goodsFilters = { search: '', category: '', city: '', neighborhood: '' };
      showToast('Your product is now listed in Goods.', 'success');
      await renderPage('profile');
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      if (submitButton && submitButton.isConnected) { submitButton.disabled = false; submitButton.textContent = originalButtonText; }
    }
    return;
  }
});

async function initialiseApp() {
  setAuthMode('login');
  if (!token) {
    showAuth();
    return;
  }
  try {
    const result = await api('/api/me');
    currentUser = result.user;
    await enterApp();
  } catch {
    localStorage.removeItem('savageToken');
    token = '';
    currentUser = null;
    showAuth();
  }
}

initialiseApp();
