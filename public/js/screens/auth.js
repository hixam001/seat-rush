import { Field, Button, Link, ErrorState } from '/ui/components/index.mjs';
import { session } from '../api.js';
import { e, checkForm, setFieldError, busy, loadInto, dateTime } from '../ui.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function signIn({ root, query, api, setTitle, navigate }) {
  setTitle('Sign in');
  root.innerHTML = `<form class="form" novalidate>
    <div class="form-alert"></div>
    ${Field({ id: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'email' })}
    ${Field({ id: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'current-password' })}
    <div class="actions">${Button({ label: 'Sign in', type: 'submit' })}${Link({ href: '#/register', label: 'Create an account' })}</div>
  </form>`;
  const form = root.querySelector('form');
  const alert = root.querySelector('.form-alert');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    alert.innerHTML = '';
    const email = form.email.value.trim();
    const password = form.password.value;
    if (!checkForm(form, {
      email: EMAIL.test(email) ? '' : 'Enter your email address.',
      password: password ? '' : 'Enter your password.',
    })) return;
    await busy(form.querySelector('button'), async () => {
      try {
        const data = await api('POST', '/auth/login', { body: { email, password }, token: null });
        session.set({ token: data.token, user: data.user });
        const next = query.next && query.next.startsWith('/') && !query.next.startsWith('/sign-in') ? query.next : '/events';
        navigate(next, 'You are signed in.');
      } catch (err) {
        alert.innerHTML = ErrorState({
          title: 'Sign in failed',
          message: err.status === 401 ? 'Email or password is incorrect.' : err.message,
        });
      }
    });
  });
}

export function register({ root, api, setTitle, navigate }) {
  setTitle('Create an account');
  root.innerHTML = `<form class="form" novalidate>
    <div class="form-alert"></div>
    ${Field({ id: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'email' })}
    ${Field({ id: 'fullName', label: 'Full name', required: true, hint: '1 to 100 characters.', autocomplete: 'name' })}
    ${Field({ id: 'password', label: 'Password', type: 'password', required: true, hint: '8 to 72 characters.', autocomplete: 'new-password' })}
    ${Field({ id: 'city', label: 'City (optional)', autocomplete: 'address-level2' })}
    <div class="actions">${Button({ label: 'Create account', type: 'submit' })}${Link({ href: '#/sign-in', label: 'Sign in instead' })}</div>
  </form>`;
  const form = root.querySelector('form');
  const alert = root.querySelector('.form-alert');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    alert.innerHTML = '';
    const email = form.email.value.trim();
    const fullName = form.fullName.value.trim();
    const password = form.password.value;
    const city = form.city.value.trim();
    const bytes = new TextEncoder().encode(password).length;
    if (!checkForm(form, {
      email: EMAIL.test(email) ? '' : 'Enter a valid email address.',
      fullName: fullName && fullName.length <= 100 ? '' : 'Enter your name, up to 100 characters.',
      password: bytes >= 8 && bytes <= 72 ? '' : 'Use 8 to 72 characters.',
      city: city.length <= 50 ? '' : 'Use up to 50 characters.',
    })) return;
    await busy(form.querySelector('button'), async () => {
      try {
        await api('POST', '/auth/register', { body: { email, password, fullName, ...(city ? { city } : {}) }, token: null });
        navigate('/sign-in', 'Account created. Sign in to continue.');
      } catch (err) {
        if (err.code === 'EMAIL_TAKEN') {
          setFieldError(form, 'email', err.message);
          form.email.focus();
        } else {
          alert.innerHTML = ErrorState({ message: err.message });
        }
      }
    });
  });
}

export async function account({ root, api, setTitle, navigate }) {
  setTitle('Your account');
  await loadInto(root, () => api('GET', '/auth/me'), (me) => {
    root.innerHTML = `<dl class="figures">${[
      ['Name', me.fullName], ['Email', me.email], ['City', me.city || 'Not set'],
      ['Role', me.role], ['Member since', dateTime(me.createdAt)],
    ].map(([k, v]) => `<div><dt>${e(k)}</dt><dd>${e(v)}</dd></div>`).join('')}</dl>
    ${Button({ label: 'Sign out', variant: 'secondary' })}`;
    root.querySelector('button').addEventListener('click', async () => {
      try {
        await api('POST', '/auth/logout');
      } catch {
        // Signing out locally must work even if the server cannot be reached.
      }
      session.clear();
      navigate('/sign-in', 'You are signed out.');
    });
  });
}
