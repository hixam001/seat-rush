import { Field, Button, Table, EmptyState } from '/ui/components/index.mjs';
import { e, money, loadInto, checkForm } from '../ui.js';

export async function admin({ root, api, setTitle }) {
  setTitle('Admin');
  root.innerHTML = `
    <section aria-labelledby="sales-heading"><h2 id="sales-heading">Sales report</h2>
      <form class="form" novalidate aria-label="Filter sales by date">
        ${Field({ id: 'from', label: 'From', type: 'date' })}
        ${Field({ id: 'to', label: 'To', type: 'date' })}
        ${Button({ label: 'Show sales', type: 'submit' })}
      </form>
      <p class="muted">The report updates when the database owner refreshes it.</p>
      <div class="sales"></div>
    </section>
    <section aria-labelledby="staff-heading"><h2 id="staff-heading">Staff directory</h2><div class="staff"></div></section>`;

  const form = root.querySelector('form');
  const sales = root.querySelector('.sales');
  const loadSales = (query) => loadInto(sales, () => api('GET', '/admin/reports/daily-sales', { query }), (data) => {
    if (data.items.length === 0) {
      sales.innerHTML = EmptyState({ title: 'No sales', message: 'There are no confirmed bookings in this range.' });
      return;
    }
    const sum = (key) => data.items.reduce((total, row) => total + Number(row[key]), 0);
    sales.innerHTML = Table({
      id: 'daily-sales',
      caption: 'Daily sales',
      rowHeaderKey: 'date',
      columns: [
        { key: 'date', label: 'Date' }, { key: 'event', label: 'Event' },
        { key: 'tickets', label: 'Tickets sold', numeric: true }, { key: 'revenue', label: 'Revenue', numeric: true },
      ],
      rows: [
        ...data.items.map((r) => ({ date: r.saleDate, event: r.title, tickets: r.ticketsSold, revenue: money(r.revenue) })),
        { date: 'Total', event: '', tickets: sum('ticketsSold'), revenue: money(sum('revenue')) },
      ],
    });
  }, { message: 'Loading sales…' });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const from = form.elements.from.value;
    const to = form.elements.to.value;
    if (checkForm(form, { to: from && to && from > to ? 'The end date must not be before the start date.' : '' })) {
      loadSales({ from, to });
    }
  });

  const staff = root.querySelector('.staff');
  loadSales({});
  await loadInto(staff, () => api('GET', '/admin/staff'), (data) => {
    if (data.items.length === 0) {
      staff.innerHTML = EmptyState({ title: 'No staff', message: 'The directory is empty.' });
      return;
    }
    staff.innerHTML = Table({
      id: 'staff',
      caption: 'Staff by reporting line',
      rowHeaderKey: 'name',
      columns: [
        { key: 'name', label: 'Name', html: true }, { key: 'level', label: 'Level', numeric: true },
        { key: 'dept', label: 'Department' }, { key: 'email', label: 'Email' }, { key: 'manager', label: 'Manager' },
      ],
      rows: data.items.map((s) => ({
        name: `<span class="indent-${Math.min(Number(s.level) || 1, 4)}">${e(s.fullName)}</span>`,
        level: s.level ?? '—',
        dept: s.deptName,
        email: s.email,
        manager: s.managerName || '—',
      })),
    });
  }, { message: 'Loading staff…' });
}
