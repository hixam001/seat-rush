'use strict';

/**
 * Admin read repository (docs/02_API_CONTRACT.md, admin section).
 * Staff directory from `v_staff_directory` + `v_org_hierarchy`; daily sales from
 * the materialized view `mv_daily_sales`. Read-only, parameterized, run through
 * the seatrush_app pool (SELECT grants on these views already exist).
 */

const { ApiError } = require('../errors/codes');
const { isConnectionError } = require('./users');

const STAFF_SQL = `
  SELECT d.staff_id, d.user_id, d.first_name, d.last_name, d.full_name, d.email, d.dept_id, d.dept_name,
         d.location, to_char(d.hire_date, 'YYYY-MM-DD') hire_date, d.manager_id, d.manager_name, d.is_active,
         h.level, h.hierarchy_path
  FROM v_staff_directory d LEFT JOIN v_org_hierarchy h ON h.staff_id = d.staff_id
  ORDER BY h.hierarchy_path NULLS LAST, d.staff_id`;

const SALES_SQL = `
  SELECT to_char(sale_date, 'YYYY-MM-DD') sale_date, event_id, event_title, category,
         confirmed_bookings, tickets_sold, gross_revenue
  FROM mv_daily_sales
  WHERE ($1::date IS NULL OR sale_date >= $1::date) AND ($2::date IS NULL OR sale_date <= $2::date)
  ORDER BY sale_date DESC, event_id`;

const numOrNull = (v) => (v === null || v === undefined ? null : Number(v));

function createAdminRepo({ pool }) {
  async function query(sql, params) {
    try {
      return (await pool.query(sql, params)).rows;
    } catch (err) {
      if (isConnectionError(err)) throw new ApiError('DB_UNAVAILABLE');
      throw err;
    }
  }

  async function staff() {
    const rows = await query(STAFF_SQL, []);
    return {
      items: rows.map((r) => ({
        staffId: Number(r.staff_id), userId: numOrNull(r.user_id), firstName: r.first_name, lastName: r.last_name,
        fullName: r.full_name, email: r.email, deptId: Number(r.dept_id), deptName: r.dept_name,
        location: r.location ?? null, hireDate: r.hire_date, managerId: numOrNull(r.manager_id),
        managerName: r.manager_name ?? null, isActive: Boolean(r.is_active),
        level: numOrNull(r.level), hierarchyPath: r.hierarchy_path ?? null,
      })),
    };
  }

  /** @param {{from: string|null, to: string|null}} range */
  async function dailySales({ from, to }) {
    const rows = await query(SALES_SQL, [from, to]);
    return {
      from, to,
      items: rows.map((r) => ({
        saleDate: r.sale_date, eventId: Number(r.event_id), title: r.event_title, category: r.category,
        confirmedBookings: Number(r.confirmed_bookings), ticketsSold: Number(r.tickets_sold),
        revenue: Number(r.gross_revenue),
      })),
    };
  }

  return { staff, dailySales };
}

module.exports = { createAdminRepo };
