export type Param = string | number | boolean | null | undefined | Param[] | { [k: string]: Param };

/**
 * Moodle's REST layer expects PHP-style nested form fields:
 *   { courseids: [1,2], options: [{ name: 'x', value: 1 }] }
 *   -> courseids[0]=1&courseids[1]=2&options[0][name]=x&options[0][value]=1
 */
export function flattenParams(params: Record<string, Param>): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const walk = (key: string, v: Param) => {
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) v.forEach((x, i) => walk(`${key}[${i}]`, x));
    else if (typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(`${key}[${k}]`, x);
    else out.push([key, typeof v === 'boolean' ? (v ? '1' : '0') : String(v)]);
  };
  for (const [k, v] of Object.entries(params)) walk(k, v);
  return out;
}
