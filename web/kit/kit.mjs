import {
  Shell, Button, Link, Field, Select, ChoiceGroup, Table, Dialog,
  createDialogController, EmptyState, LoadingState, ErrorState, showToast, Badge,
} from '../components/index.mjs';

const section = (id, title, body) =>
  `<section aria-labelledby="${id}"><h2 id="${id}">${title}</h2><div class="stack">${body}</div></section>`;

const cities = [
  { value: '', label: 'Any city' },
  { value: 'lahore', label: 'Lahore' },
  { value: 'karachi', label: 'Karachi' },
];

const columns = [
  { key: 'seat', label: 'Seat' },
  { key: 'section', label: 'Section' },
  { key: 'price', label: 'Price (PKR)', numeric: true },
];
const rows = [
  { seat: 'A-1', section: 'A', price: '2,500' },
  { seat: 'A-2', section: 'A', price: '2,500' },
  { seat: 'B-7', section: 'B', price: '1,800' },
];

const content = [
  '<p>Internal page. Every shared component in every state, for review and automated checks.</p>',
  '<div class="grid">',
  section('kit-buttons', 'Buttons', [
    Button({ label: 'Book seats' }),
    Button({ label: 'View details', variant: 'secondary' }),
    Button({ label: 'Cancel booking', variant: 'danger' }),
    Button({ label: 'Pay now (unavailable)', disabled: true }),
  ].join(' ')),
  section('kit-links', 'Links', [
    `<p>${Link({ href: '#kit-buttons', label: 'Go to buttons' })}</p>`,
    `<p>${Link({ href: '#kit-links', label: 'Current page link', current: true })}</p>`,
  ].join('')),
  section('kit-fields', 'Fields', [
    Field({ id: 'kit-email', label: 'Email', type: 'email', autocomplete: 'email', required: true }),
    Field({ id: 'kit-name', label: 'Full name', hint: 'Between 1 and 100 characters.', autocomplete: 'name' }),
    Field({ id: 'kit-password', label: 'Password', type: 'password', hint: 'At least 8 characters.', error: 'Password is too short.', autocomplete: 'new-password', required: true }),
  ].join('')),
  section('kit-selects', 'Selects', [
    Select({ id: 'kit-city', label: 'City', options: cities, hint: 'Filter events by city.' }),
    Select({ id: 'kit-city-error', label: 'Payment city', options: cities, error: 'Choose a city.', required: true }),
  ].join('')),
  section('kit-choices', 'Checkboxes and radios', [
    ChoiceGroup({ id: 'kit-categories', legend: 'Categories', options: [
      { value: 'concert', label: 'Concert' },
      { value: 'conference', label: 'Conference' },
      { value: 'sports', label: 'Sports', disabled: true },
    ], checked: ['concert'], hint: 'Choose any number.' }),
    ChoiceGroup({ id: 'kit-method', legend: 'Payment method', type: 'radio', options: [
      { value: 'card', label: 'Card' },
      { value: 'wallet', label: 'Wallet' },
    ], error: 'Choose a payment method.' }),
  ].join('')),
  section('kit-dialog', 'Dialog and toast', [
    Button({ label: 'Open cancel dialog', id: 'kit-dialog-open', controls: 'kit-cancel-dialog' }),
    Button({ label: 'Show toast', variant: 'secondary', id: 'kit-toast' }),
    '<p id="kit-dialog-result">Dialog result: none</p>',
  ].join('')),
  '</div>',
  section('kit-table', 'Table', Table({ id: 'kit-seats', caption: 'Available seats', columns, rows, rowHeaderKey: 'seat' })),
  section('kit-badges', 'Status badges', [
    Badge({ label: 'On sale', tone: 'success', live: true }),
    Badge({ label: 'Held', tone: 'warning' }),
    Badge({ label: 'Sold out' }),
    Badge({ label: 'Cancelled', tone: 'danger' }),
    Badge({ label: 'Music', tone: 'primary' }),
    Badge({ label: 'Demo mode', tone: 'secondary' }),
  ].join(' ')),
  section('kit-states', 'States', [
    LoadingState({ message: 'Loading events…' }),
    EmptyState({ title: 'No events found', message: 'Try another city or search term.', action: Link({ href: '#kit-fields', label: 'Change filters' }) }),
    ErrorState({ message: 'Events could not be loaded. Check your connection and try again.', action: Button({ label: 'Try again', variant: 'secondary' }) }),
  ].join('')),
  Dialog({
    id: 'kit-cancel-dialog',
    title: 'Cancel this booking?',
    body: '<p>Your seats return to sale and a paid booking is refunded.</p>',
    confirmLabel: 'Cancel booking',
    cancelLabel: 'Keep booking',
    danger: true,
  }),
].join('');

document.body.innerHTML = Shell({
  title: 'Component kit',
  navItems: [
    { href: '#kit-buttons', label: 'Buttons' },
    { href: '#kit-fields', label: 'Fields' },
    { href: '#kit-table', label: 'Table' },
    { href: '/kit/', label: 'Kit' },
  ],
  currentHref: '/kit/',
  content,
});

const region = document.getElementById('toast-region');
const result = document.getElementById('kit-dialog-result');
const controller = createDialogController(document.getElementById('kit-cancel-dialog'), {
  onClose: (value) => {
    result.textContent = `Dialog result: ${value}`;
    showToast(region, `Dialog closed: ${value}`);
  },
});
const opener = document.getElementById('kit-dialog-open');
opener.addEventListener('click', () => controller.open(opener));
document.getElementById('kit-toast').addEventListener('click', () => showToast(region, 'Seats held for 10 minutes.'));
