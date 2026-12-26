/** Shell, navigation and hash router. One screen module per screen area. */
import { Shell, Link, showToast, ErrorState } from '/ui/components/index.mjs';
import { request, session } from './api.js';
import { showError } from './ui.js';
import { mountHood } from './hood.js';

const ID = '(\\d+)';

// [pattern, module, export, { auth, roles }]
const ROUTES = [
  ['/events', 'events', 'list'],
  [`/events/${ID}`, 'event-detail', 'detail'],
  [`/events/${ID}/book`, 'booking', 'book', { auth: true }],
  ['/bookings', 'bookings', 'list', { auth: true }],
  [`/bookings/${ID}`, 'bookings', 'detail', { auth: true }],
  ['/sign-in', 'auth', 'signIn'],
  ['/register', 'auth', 'register'],
  ['/account', 'auth', 'account', { auth: true }],
  ['/organizer', 'organizer', 'events', { auth: true, roles: ['organizer', 'admin'] }],
  ['/organizer/new', 'organizer', 'create', { auth: true, roles: ['organizer'] }],
  [`/organizer/${ID}`, 'organizer', 'dashboard', { auth: true, roles: ['organizer', 'admin'] }],
  ['/admin', 'admin', 'admin', { auth: true, roles: ['admin'] }],
  ['/demo', 'concurrency', 'demo', { auth: true }],
  ['/under-the-hood', 'hood', 'live', { auth: true }],
].map(([pattern, module, name, opts = {}]) => ({ regex: new RegExp(`^${pattern}$`), module, name, ...opts }));

function navItems(user) {
  const items = [{ href: '#/events', label: 'Events' }];
  if (!user) {
    return [...items, { href: '#/sign-in', label: 'Sign in' }, { href: '#/register', label: 'Create account' }];
  }
  items.push({ href: '#/bookings', label: 'My bookings' });
  if (user.role === 'organizer' || user.role === 'admin') items.push({ href: '#/organizer', label: 'My events' });
  if (user.role === 'admin') items.push({ href: '#/admin', label: 'Admin' });
  items.push({ href: '#/demo', label: 'Concurrency demo' });
  if (hood) items.push({ href: '#/under-the-hood', label: 'Under the hood' });
  items.push({ href: '#/account', label: 'Account' });
  return items;
}

document.body.innerHTML = Shell({ title: 'SeatRush', content: '' });
const main = document.getElementById('main');
const heading = main.querySelector('h1');
const navList = document.querySelector('.shell-nav ul');
const toastRegion = document.getElementById('toast-region');

let hood = null; // the panel, in demo mode only
let leave = [];
let notice = null;

function setTitle(title) {
  heading.textContent = title;
  document.title = `${title} · SeatRush`;
}

export function navigate(path, message) {
  notice = message || null;
  if (location.hash === `#${path}`) render(true);
  else location.hash = path;
}

async function render(moveFocus) {
  leave.forEach((fn) => fn());
  leave = [];

  const [path, search = ''] = (location.hash.slice(1) || '/events').split('?');
  const user = session.get()?.user || null;
  const match = ROUTES.map((r) => ({ r, m: path.match(r.regex) })).find((x) => x.m);
  const current = `#/${path.split('/')[1] || 'events'}`;
  navList.innerHTML = navItems(user)
    .map((i) => `<li>${Link({ ...i, current: i.href === current })}</li>`)
    .join('');

  // A new container per navigation: late responses write to a detached node.
  const root = document.createElement('div');
  root.className = 'screen stack';
  main.querySelector('.screen')?.remove();
  main.insertBefore(root, hood);
  if (moveFocus) main.focus();

  if (notice) {
    showToast(toastRegion, notice);
    notice = null;
  }

  if (!match) {
    setTitle('Page not found');
    root.innerHTML = ErrorState({ message: 'There is no page at this address.', action: Link({ href: '#/events', label: 'Find events' }) });
    return;
  }
  const { r, m } = match;
  if (r.auth && !user) {
    navigate(`/sign-in?next=${encodeURIComponent(location.hash.slice(1))}`, 'Sign in to continue.');
    return;
  }
  if (r.roles && !r.roles.includes(user.role)) {
    setTitle('No access');
    root.innerHTML = ErrorState({ message: 'Your account does not have permission to see this page.', action: Link({ href: '#/events', label: 'Find events' }) });
    return;
  }

  const ctx = {
    root,
    user,
    params: m.slice(1).map(Number),
    query: Object.fromEntries(new URLSearchParams(search)),
    api: request,
    setTitle,
    navigate,
    toast: (message) => showToast(toastRegion, message),
    onLeave: (fn) => leave.push(fn),
    reload: () => render(false),
  };
  try {
    const screen = await import(`./screens/${r.module}.js`);
    if (root.isConnected) await screen[r.name](ctx);
  } catch (err) {
    showError(root, err, { retry: () => render(false) });
  }
}

// The skip link must move focus, not change the route.
document.querySelector('.skip-link').addEventListener('click', (event) => {
  event.preventDefault();
  main.focus();
});
window.addEventListener('hashchange', () => render(true));
window.addEventListener('seatrush:signed-out', () => {
  navigate(`/sign-in?next=${encodeURIComponent(location.hash.slice(1))}`, 'Your session ended. Sign in again.');
});

// Ask once whether demo mode is on; without an answer the app works as usual.
try {
  if ((await request('GET', '/demo/config')).enabled) hood = mountHood(main, request);
} catch { /* leave the panel off */ }
render(false);
