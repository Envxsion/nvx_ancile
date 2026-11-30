/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone tool: units
 *  Ref      |  K2a · K2a §3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  "5 km in miles", "100 f to c", "2 gib in mb", "90 min in
 *           |  hours" answered in place.
 *  How      |  Each unit is a factor to its kind's base unit (metres,
 *           |  kilograms, seconds, bytes, litres, metres per second,
 *           |  square metres); temperature is worked out on its own.
 *           |  Two units of different kinds say so.
 *  Note     |  Gallons, pints and cups are US measures; the detail line
 *           |  says so. Currency needs today's rates from the web, so
 *           |  it is not here (`TODO(phase-5): K4 part 3`).
 * ------------------------------------------------------------------
 */

import { formatNumber, type ToolAnswer } from './types';

type Kind = 'length' | 'mass' | 'time' | 'data' | 'volume' | 'speed' | 'area' | 'temperature';

interface Unit {
  kind: Kind;
  factor: number;
  name: string;
  plural: string;
}

const U = (kind: Kind, factor: number, name: string, plural = `${name}s`): Unit => ({
  kind,
  factor,
  name,
  plural,
});

const UNITS: Readonly<Record<string, Unit>> = {
  m: U('length', 1, 'metre'),
  km: U('length', 1000, 'kilometre'),
  cm: U('length', 0.01, 'centimetre'),
  mm: U('length', 0.001, 'millimetre'),
  um: U('length', 1e-6, 'micrometre'),
  nm: U('length', 1e-9, 'nanometre'),
  mi: U('length', 1609.344, 'mile'),
  yd: U('length', 0.9144, 'yard'),
  ft: U('length', 0.3048, 'foot', 'feet'),
  in: U('length', 0.0254, 'inch', 'inches'),
  nmi: U('length', 1852, 'nautical mile'),
  kg: U('mass', 1, 'kilogram'),
  g: U('mass', 0.001, 'gram'),
  mg: U('mass', 1e-6, 'milligram'),
  t: U('mass', 1000, 'tonne'),
  lb: U('mass', 0.45359237, 'pound'),
  oz: U('mass', 0.028349523125, 'ounce'),
  st: U('mass', 6.35029318, 'stone', 'stone'),
  s: U('time', 1, 'second'),
  ms: U('time', 0.001, 'millisecond'),
  min: U('time', 60, 'minute'),
  h: U('time', 3600, 'hour'),
  d: U('time', 86400, 'day'),
  wk: U('time', 604800, 'week'),
  yr: U('time', 31557600, 'year'),
  b: U('data', 1, 'byte'),
  bit: U('data', 0.125, 'bit'),
  kb: U('data', 1e3, 'kilobyte'),
  mb: U('data', 1e6, 'megabyte'),
  gb: U('data', 1e9, 'gigabyte'),
  tb: U('data', 1e12, 'terabyte'),
  kib: U('data', 1024, 'kibibyte'),
  mib: U('data', 1024 ** 2, 'mebibyte'),
  gib: U('data', 1024 ** 3, 'gibibyte'),
  tib: U('data', 1024 ** 4, 'tebibyte'),
  l: U('volume', 1, 'litre'),
  ml: U('volume', 0.001, 'millilitre'),
  m3: U('volume', 1000, 'cubic metre'),
  gal: U('volume', 3.785411784, 'US gallon'),
  qt: U('volume', 0.946352946, 'US quart'),
  pt: U('volume', 0.473176473, 'US pint'),
  cup: U('volume', 0.2365882365, 'US cup'),
  floz: U('volume', 0.0295735295625, 'US fluid ounce'),
  mps: U('speed', 1, 'metre per second', 'metres per second'),
  kmh: U('speed', 1 / 3.6, 'kilometre per hour', 'kilometres per hour'),
  mph: U('speed', 0.44704, 'mile per hour', 'miles per hour'),
  kn: U('speed', 0.514444, 'knot'),
  m2: U('area', 1, 'square metre'),
  km2: U('area', 1e6, 'square kilometre'),
  ha: U('area', 1e4, 'hectare'),
  acre: U('area', 4046.8564224, 'acre'),
  ft2: U('area', 0.09290304, 'square foot', 'square feet'),
  c: U('temperature', 1, 'degree Celsius', 'degrees Celsius'),
  f: U('temperature', 1, 'degree Fahrenheit', 'degrees Fahrenheit'),
  k: U('temperature', 1, 'kelvin', 'kelvin'),
};

/** Other ways to write a unit, folded. */
const ALIAS: Readonly<Record<string, string>> = {
  metre: 'm',
  metres: 'm',
  meter: 'm',
  meters: 'm',
  kilometre: 'km',
  kilometres: 'km',
  kilometer: 'km',
  kilometers: 'km',
  kms: 'km',
  centimetre: 'cm',
  centimetres: 'cm',
  centimeter: 'cm',
  centimeters: 'cm',
  millimetre: 'mm',
  millimetres: 'mm',
  millimeter: 'mm',
  millimeters: 'mm',
  mile: 'mi',
  miles: 'mi',
  yard: 'yd',
  yards: 'yd',
  foot: 'ft',
  feet: 'ft',
  inch: 'in',
  inches: 'in',
  kilogram: 'kg',
  kilograms: 'kg',
  kilo: 'kg',
  kilos: 'kg',
  kgs: 'kg',
  gram: 'g',
  grams: 'g',
  milligram: 'mg',
  milligrams: 'mg',
  tonne: 't',
  tonnes: 't',
  ton: 't',
  tons: 't',
  pound: 'lb',
  pounds: 'lb',
  lbs: 'lb',
  ounce: 'oz',
  ounces: 'oz',
  stone: 'st',
  second: 's',
  seconds: 's',
  sec: 's',
  secs: 's',
  millisecond: 'ms',
  milliseconds: 'ms',
  minute: 'min',
  minutes: 'min',
  mins: 'min',
  hour: 'h',
  hours: 'h',
  hr: 'h',
  hrs: 'h',
  day: 'd',
  days: 'd',
  week: 'wk',
  weeks: 'wk',
  year: 'yr',
  years: 'yr',
  byte: 'b',
  bytes: 'b',
  bits: 'bit',
  kilobyte: 'kb',
  kilobytes: 'kb',
  megabyte: 'mb',
  megabytes: 'mb',
  gigabyte: 'gb',
  gigabytes: 'gb',
  terabyte: 'tb',
  terabytes: 'tb',
  litre: 'l',
  litres: 'l',
  liter: 'l',
  liters: 'l',
  millilitre: 'ml',
  millilitres: 'ml',
  milliliter: 'ml',
  gallon: 'gal',
  gallons: 'gal',
  quart: 'qt',
  quarts: 'qt',
  pint: 'pt',
  pints: 'pt',
  cups: 'cup',
  'fl oz': 'floz',
  'm/s': 'mps',
  'km/h': 'kmh',
  kph: 'kmh',
  knot: 'kn',
  knots: 'kn',
  hectare: 'ha',
  hectares: 'ha',
  acres: 'acre',
  sqft: 'ft2',
  'sq ft': 'ft2',
  'sq m': 'm2',
  sqm: 'm2',
  celsius: 'c',
  '°c': 'c',
  centigrade: 'c',
  fahrenheit: 'f',
  '°f': 'f',
  kelvin: 'k',
  'degrees c': 'c',
  'degrees f': 'f',
  'degrees celsius': 'c',
  'degrees fahrenheit': 'f',
};

export function unitOf(raw: string): string | null {
  const w = raw.trim().toLowerCase().replace(/\.$/, '');
  if (w in UNITS) return w;
  return ALIAS[w] ?? null;
}

function toKelvin(v: number, u: string): number {
  if (u === 'c') return v + 273.15;
  if (u === 'f') return ((v - 32) * 5) / 9 + 273.15;
  return v;
}
function fromKelvin(v: number, u: string): number {
  if (u === 'c') return v - 273.15;
  if (u === 'f') return ((v - 273.15) * 9) / 5 + 32;
  return v;
}

/** The value in the other unit, or a reason it cannot be. */
export function convert(value: number, from: string, to: string): number | 'kinds' {
  const a = UNITS[from];
  const b = UNITS[to];
  if (!a || !b || a.kind !== b.kind) return 'kinds';
  if (a.kind === 'temperature') return fromKelvin(toKelvin(value, from), to);
  return (value * a.factor) / b.factor;
}

const RE = /^(-?\d+(?:[.,]\d+)*)\s*([a-z°/ ²³0-9]+?)\s+(?:in|to|as|into)\s+([a-z°/ ²³0-9]+?)\??$/i;

export function units(query: string): ToolAnswer | null {
  const m = RE.exec(query.trim().replace(/²/g, '2').replace(/³/g, '3'));
  if (!m) return null;
  const value = Number((m[1] as string).replace(/,(?=\d{3}\b)/g, ''));
  const from = unitOf(m[2] as string);
  const to = unitOf(m[3] as string);
  if (!from || !to || Number.isNaN(value)) return null;
  const a = UNITS[from] as Unit;
  const b = UNITS[to] as Unit;
  const r = convert(value, from, to);
  if (r === 'kinds')
    return {
      tool: 'units',
      title: `${a.plural} and ${b.plural} measure different things`,
      detail: `One is ${a.kind}, the other ${b.kind}.`,
      problem: true,
    };
  const shown = formatNumber(r, 8);
  const us = a.name.startsWith('US') || b.name.startsWith('US');
  return {
    tool: 'units',
    title: `${shown} ${Math.abs(r) === 1 ? b.name : b.plural}`,
    detail: `${formatNumber(value)} ${Math.abs(value) === 1 ? a.name : a.plural}${us ? ' (US measures)' : ''}`,
    copy: String(Number(r.toPrecision(10))),
  };
}
