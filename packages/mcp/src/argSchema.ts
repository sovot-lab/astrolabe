type Schema = Record<string, unknown>;

function typeOk(type: string, v: unknown): boolean {
  switch (type) {
    case 'null': return v === null;
    case 'array': return Array.isArray(v);
    case 'object': return typeof v === 'object' && v !== null && !Array.isArray(v);
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'integer': return typeof v === 'number' && Number.isInteger(v);
    default: return typeof v === type;
  }
}

/** Returns the first violation of the JSON Schema subset the tool definitions use, or null. */
export function validateArgs(schema: Schema, value: unknown, at = 'arguments'): string | null {
  const types = schema.type === undefined ? [] : ([] as string[]).concat(schema.type as string | string[]);
  if (types.length > 0 && !types.some((t) => typeOk(t, value))) {
    return `${at} must be ${types.join(' or ')}`;
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return `${at} must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')}`;
  }
  if (Array.isArray(value)) {
    const { minItems, maxItems, items } = schema as { minItems?: number; maxItems?: number; items?: Schema };
    if (minItems !== undefined && value.length < minItems) return `${at} needs at least ${minItems} items`;
    if (maxItems !== undefined && value.length > maxItems) return `${at} allows at most ${maxItems} items`;
    if (items) {
      for (let i = 0; i < value.length; i++) {
        const err = validateArgs(items, value[i], `${at}[${i}]`);
        if (err) return err;
      }
    }
  } else if (typeof value === 'object' && value !== null) {
    const obj = value as Record<string, unknown>;
    const props = (schema.properties ?? {}) as Record<string, Schema>;
    for (const key of (schema.required ?? []) as string[]) {
      if (!Object.hasOwn(obj, key) || obj[key] === undefined) return `${at}.${key} is required`;
    }
    for (const [key, sub] of Object.entries(props)) {
      if (Object.hasOwn(obj, key) && obj[key] !== undefined) {
        const err = validateArgs(sub, obj[key], `${at}.${key}`);
        if (err) return err;
      }
    }
    if (schema.additionalProperties === false) {
      const extra = Object.keys(obj).find((k) => !Object.hasOwn(props, k));
      if (extra) return `${at}.${extra} is not allowed`;
    }
  }
  return null;
}
