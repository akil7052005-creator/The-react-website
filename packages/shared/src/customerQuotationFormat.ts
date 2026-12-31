import { z } from 'zod'

// A customer quotation "format" (template): how the image is arranged and coloured. A studio can make several
// (Customize format on the Quotations page) and pick one per quotation. The built-in design ("Classic") is not stored:
// a quotation with no format shows exactly the design it always had. Only fixed choices are allowed here (a hex colour,
// a section name, short plain text), so nothing a studio types can change the page's code.

/** Templates a studio can keep (Classic, the built-in design, is not counted). */
export const CQ_FORMATS_MAX = 3
export const CQ_FORMAT_NAME_MAX = 40
export const CQ_LABEL_MAX = 40

/** The middle sections the studio can put in any order (the header is always first and the contact footer always last). */
export const CQ_SECTION_IDS = ['title', 'details', 'table', 'bottom'] as const
export type CqSectionId = (typeof CQ_SECTION_IDS)[number]
export const CQ_SECTION_LABELS: Record<CqSectionId, string> = {
  title: 'Quotation title',
  details: 'Customer and event details',
  table: 'Descriptions',
  bottom: 'Items to be delivered and Total',
}

/** Parts that can be switched off. The descriptions and the Total are the quotation itself, so they always show. */
export const CQ_HIDEABLE = ['header', 'title', 'details', 'footer'] as const
export type CqHideable = (typeof CQ_HIDEABLE)[number]
export const CQ_HIDEABLE_LABELS: Record<CqHideable, string> = {
  header: 'Logo and studio name',
  title: 'Quotation title',
  details: 'Customer and event details',
  footer: 'Contact footer',
}

/** Every heading in the image that the studio can reword (empty = the original wording). */
export const CQ_LABEL_DEFAULTS = {
  quotation: 'Quotation',
  preparedFor: 'Prepared for',
  event: 'Event',
  events: 'Events',
  location: 'Location',
  phone: 'Phone',
  date: 'Date',
  dates: 'Dates',
  description: 'DESCRIPTION',
  quantity: 'QUANTITY',
  items: 'Items to be delivered',
  total: 'TOTAL',
  gstNote: 'Price includes GST',
  thanks: 'Thank you for choosing us!',
} as const
export type CqLabelKey = keyof typeof CQ_LABEL_DEFAULTS
export const CQ_LABEL_KEYS = Object.keys(CQ_LABEL_DEFAULTS) as CqLabelKey[]
export const CQ_LABEL_NAMES: Record<CqLabelKey, string> = {
  quotation: 'Main title',
  preparedFor: '“Prepared for”',
  event: '“Event”',
  events: '“Events” (more than one event)',
  location: '“Location”',
  phone: '“Phone”',
  date: '“Date”',
  dates: '“Dates” (more than one event)',
  description: 'Descriptions column',
  quantity: 'Quantity column',
  items: 'Items to be delivered',
  total: 'Total',
  gstNote: 'GST line under the Total',
  thanks: 'Thank-you note',
}

export const CQ_COLOUR_KEYS = ['brand', 'accent', 'background', 'text', 'muted'] as const
export type CqColourKey = (typeof CQ_COLOUR_KEYS)[number]

const blank = (v: unknown) => (v === '' || v === null ? undefined : v)
const colour = z.preprocess(blank, z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a colour like #0C447C').transform((s) => s.toUpperCase()).optional())
const label = z.preprocess(
  (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim() || undefined : blank(v)),
  z.string().max(CQ_LABEL_MAX, `At most ${CQ_LABEL_MAX} characters`).optional(),
)

export const cqFormatSchema = z.object({
  /** Missing = the original colour: `brand` follows Settings → Quotation image, the rest follow `brand`. */
  colours: z
    .object({ brand: colour, accent: colour, background: colour, text: colour, muted: colour })
    .default({}),
  order: z
    .array(z.enum(CQ_SECTION_IDS))
    .default([...CQ_SECTION_IDS])
    .refine((o) => o.length === CQ_SECTION_IDS.length && CQ_SECTION_IDS.every((s) => o.includes(s)), 'Every section must appear once'),
  hidden: z
    .array(z.enum(CQ_HIDEABLE))
    .default([])
    .transform((h) => CQ_HIDEABLE.filter((x) => h.includes(x))),
  headerAlign: z.enum(['left', 'center']).default('left'),
  showThanks: z.boolean().default(true),
  showQuantity: z.boolean().default(true),
  showGstNote: z.boolean().default(true),
  labels: z
    .object(Object.fromEntries(CQ_LABEL_KEYS.map((k) => [k, label])) as Record<CqLabelKey, typeof label>)
    .default({}),
})
export type CqFormatConfig = z.output<typeof cqFormatSchema>
export type CqFormatInput = z.input<typeof cqFormatSchema>

/** The built-in design: every setting at its original value. */
export const CQ_DEFAULT_FORMAT: CqFormatConfig = cqFormatSchema.parse({})

/** A saved config, or the built-in one if it can't be read (a format never breaks a quotation). */
export function cqFormatOf(config: unknown): CqFormatConfig {
  const r = cqFormatSchema.safeParse(config ?? {})
  return r.success ? r.data : CQ_DEFAULT_FORMAT
}

/** True when `config` changes nothing about the design (so the image and its stored hash stay as before). */
export function cqIsDefaultFormat(config: unknown) {
  return JSON.stringify(cqFormatOf(config)) === JSON.stringify(CQ_DEFAULT_FORMAT)
}

export const cqFormatBodySchema = z.object({
  name: z.preprocess(
    (v) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : v),
    z.string({ error: 'Give the template a name' }).min(1, 'Give the template a name').max(CQ_FORMAT_NAME_MAX, `At most ${CQ_FORMAT_NAME_MAX} characters`),
  ),
  config: cqFormatSchema,
})
export type CqFormatBody = z.output<typeof cqFormatBodySchema>
export type CqFormatBodyInput = z.input<typeof cqFormatBodySchema>

export const cqFormatDefaultSchema = z.object({ formatId: z.preprocess(blank, z.uuid().nullable().optional()) })

export interface CqFormatDto {
  id: string
  name: string
  /** The format new quotations start with. */
  isDefault: boolean
  config: CqFormatConfig
  updatedAt: string
}

/** The light list the quotation form's Template box uses. */
export interface CqFormatOption {
  id: string
  name: string
  isDefault: boolean
}

// ---------------------------------------------------------------- colour checks (the designer warns, never blocks)

const lin = (v: number) => {
  const c = v / 255
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}
/** WCAG relative luminance of #RRGGBB. */
export function cqLuminance(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
}
/** WCAG contrast ratio of two #RRGGBB colours (1 to 21). */
export function cqContrast(a: string, b: string) {
  const [hi, lo] = [cqLuminance(a), cqLuminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Ready-made colour schemes (a click fills the colour boxes; every box can then be changed). */
export const CQ_COLOUR_THEMES: { name: string; colours: Partial<Record<CqColourKey, string>> }[] = [
  { name: 'Navy', colours: { brand: '#0C447C' } },
  { name: 'Wine', colours: { brand: '#7B1E3A' } },
  { name: 'Emerald', colours: { brand: '#0B6B4F' } },
  { name: 'Teal', colours: { brand: '#0F766E' } },
  { name: 'Royal purple', colours: { brand: '#5B2A86' } },
  { name: 'Charcoal', colours: { brand: '#2E3440' } },
  { name: 'Rose gold', colours: { brand: '#9C4A5A', accent: '#D99A8B' } },
  { name: 'Gold and black', colours: { brand: '#1F1B16', accent: '#B8892B', background: '#FBF6EA' } },
]
