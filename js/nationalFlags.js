import { REAL_COUNTRIES } from './aiConfig.js';

const flagUrls = import.meta.glob('../assets/national-flags/*.svg', { eager: true, import: 'default', query: '?url&no-inline' });
const flagByName = new Map(REAL_COUNTRIES.map(({ id, name }) => [name, flagUrls[`../assets/national-flags/${id}.svg`]]));

export function nationalFlagSource(name) {
  return flagByName.get(name);
}
