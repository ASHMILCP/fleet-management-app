/**
 * The live database names some columns differently from schema.sql:
 * profiles use `name` + `status`, vehicles use `status`.
 * Read rows with select('*') and pass them through these helpers so the
 * rest of the code can keep using `full_name` and `is_active`.
 */
export function normProfile<T extends Record<string, any>>(p: T): T & { full_name: string; is_active: boolean } {
  return {
    ...p,
    full_name: String(p.full_name || p.name || p.username || 'Driver'),
    is_active: p.status
      ? String(p.status).toUpperCase() === 'ACTIVE'
      : p.is_active !== undefined && p.is_active !== null
      ? Boolean(p.is_active)
      : true,
  };
}

export function normVehicle<T extends Record<string, any>>(v: T): T & { is_active: boolean } {
  return {
    ...v,
    is_active: v.status
      ? String(v.status).toUpperCase() === 'ACTIVE'
      : v.is_active !== undefined && v.is_active !== null
      ? Boolean(v.is_active)
      : true,
  };
}
