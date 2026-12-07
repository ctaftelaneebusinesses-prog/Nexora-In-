/** Zod schemas shared by client forms and server validation. */
import { z } from 'zod';

const str = (max = 200) => z.string().trim().max(max);
const req = (max = 200) => z.string().trim().min(1, 'Required').max(max);
export const timeStr = z.union([z.literal(''), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM')]);
export const dateStr = z.union([z.literal(''), z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')]);
const url = z.union([z.literal(''), z.string().trim().max(600).regex(/^https?:\/\//i, 'Must start with http:// or https://')]);
export const emailStr = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email')).pipe(z.string().max(200));
export const passwordStr = z.string().min(8, 'At least 8 characters').max(72);

export const signupSchema = z.object({
  name: req(80),
  email: emailStr,
  password: passwordStr,
  workspaceName: str(80).optional(),
});
export const loginSchema = z.object({ email: emailStr, password: z.string().min(1).max(200) });

export const DEPARTMENTS = [
  'Direction', 'Writer', 'AD', 'Producer', 'DOP', 'Camera', 'Actor', 'Editor', 'Art', 'Costume',
  'Makeup', 'Sound', 'Lighting', 'Production', 'Music', 'Other',
];

export const inviteSchema = z.object({
  name: req(80),
  email: emailStr,
  phone: str(30).default(''),
  department: str(60).default(''),
});

export const PROJECT_TYPES = ['FEATURE', 'SHORT', 'WEB_SERIES', 'AD', 'MUSIC_VIDEO'] as const;
export const PROJECT_TYPE_LABELS: Record<(typeof PROJECT_TYPES)[number], string> = {
  FEATURE: 'Feature film',
  SHORT: 'Short film',
  WEB_SERIES: 'Web series',
  AD: 'Ad',
  MUSIC_VIDEO: 'Music video',
};
export const PROJECT_STATUSES = ['DEVELOPMENT', 'PRE_PRODUCTION', 'PRODUCTION', 'POST_PRODUCTION', 'COMPLETED'] as const;

export const projectSchema = z.object({
  title: req(120),
  type: z.enum(PROJECT_TYPES),
  logline: str(600).default(''),
  genre: str(60).default(''),
  language: str(60).default(''),
  status: z.enum(PROJECT_STATUSES).default('DEVELOPMENT'),
  director: str(80).default(''),
  producer: str(80).default(''),
});

export const shareSchema = z.object({
  shares: z
    .array(z.object({ userId: z.string(), permission: z.enum(['VIEW', 'EDIT']), canExport: z.boolean().default(true) }))
    .max(200),
});

export const DOC_KINDS = ['STORY', 'SYNOPSIS', 'TREATMENT', 'CHARACTER_NOTES', 'SCRIPT_NOTES', 'SCREENPLAY'] as const;
export type DocKind = (typeof DOC_KINDS)[number];
export const DOC_KIND_LABELS: Record<DocKind, string> = {
  STORY: 'Story',
  SYNOPSIS: 'Synopsis',
  TREATMENT: 'Treatment',
  CHARACTER_NOTES: 'Character notes',
  SCRIPT_NOTES: 'Script notes',
  SCREENPLAY: 'Screenplay',
};

export const documentSettingsSchema = z.object({
  pageSize: z.enum(['A4', 'LETTER']).default('A4'),
  sceneNumbers: z.boolean().default(true),
  revisionMode: z.boolean().default(false),
  revisionColor: str(20).default('blue'),
  titlePage: z
    .object({
      title: str(200).default(''),
      byLine: str(100).default(''),
      writtenBy: str(200).default(''),
      basedOn: str(300).default(''),
      contact: str(400).default(''),
      draftDate: str(60).default(''),
    })
    .partial()
    .default({}),
});

export const saveDocumentSchema = z.object({
  baseRevision: z.number().int().min(0),
  title: req(160).optional(),
  contentJson: z.looseObject({ type: z.literal('doc') }).optional(),
  settings: documentSettingsSchema.optional(),
});

export const characterSchema = z.object({
  name: req(80),
  actorUserId: z.string().nullable().default(null),
  actorName: str(80).default(''),
  phone: str(30).default(''),
  email: z.union([z.literal(''), emailStr]).default(''),
});

export const CONTACT_CATEGORIES = ['CAST', 'CREW', 'VENDOR'] as const;
export type ContactCategory = (typeof CONTACT_CATEGORIES)[number];
export const CATEGORY_LABELS: Record<ContactCategory, string> = { CAST: 'Cast', CREW: 'Crew', VENDOR: 'Vendors' };
export const CATEGORY_DEPARTMENTS: Record<ContactCategory, string[]> = {
  CAST: ['Actor', 'Principal', 'Stunt Performer', 'Background Actor'],
  CREW: ['Direction', 'Production', 'AD', 'Camera', 'Lighting', 'Sound', 'Art', 'Costume', 'Make-up', 'Editing', 'Other'],
  VENDOR: ['Equipment', 'Catering', 'Transport', 'Studio', 'Location services', 'Other'],
};

export const BEAT_COLORS = ['copper', 'blue', 'green', 'purple', 'red', 'yellow'] as const;
export type BeatColor = (typeof BEAT_COLORS)[number];
export const MAX_BEAT_PAGE = 210;

export const beatSchema = z.object({
  title: req(200),
  description: str(2000).default(''),
  color: z.enum(BEAT_COLORS).default('copper'),
  /** null while the beat is not placed on a page. */
  page: z.number().int().min(1).max(MAX_BEAT_PAGE).nullable().default(null),
  span: z.number().int().min(1).max(30).default(1),
  documentId: z.string().nullable().default(null),
  blockId: str(40).nullable().default(null),
});

export const actsSchema = z.object({
  acts: z
    .array(z.object({ name: req(60), summary: str(400).default(''), endPage: z.number().int().min(1).max(MAX_BEAT_PAGE) }))
    .min(1)
    .max(12)
    .refine((acts) => acts.every((a, i) => i === 0 || a.endPage > acts[i - 1].endPage), 'Each act must end after the one before it.'),
});
export type Act = z.infer<typeof actsSchema>['acts'][number];

export const contactSchema = z.object({
  category: z.enum(CONTACT_CATEGORIES).default('CREW'),
  notes: str(1000).default(''),
  /** Cast only: the script characters this person plays. */
  characterIds: z.array(z.string()).max(50).optional(),
  userId: z.string().nullable().default(null),
  name: req(80),
  department: str(60).default(''),
  role: str(60).default(''),
  phone: str(30).default(''),
  email: z.union([z.literal(''), emailStr]).default(''),
});

export const locationSchema = z.object({
  name: req(120),
  type: z.enum(['INT', 'EXT', 'BOTH']).default('BOTH'),
  address: str(500).default(''),
  lat: z.number().min(-90).max(90).nullable().default(null),
  lng: z.number().min(-180).max(180).nullable().default(null),
  mapUrl: url.default(''),
  contactName: str(80).default(''),
  contactPhone: str(30).default(''),
  permitStatus: z.enum(['NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED']).default('PENDING'),
  availability: z.array(z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: dateStr })).max(50).default([]),
  rent: str(100).default(''),
  notes: str(2000).default(''),
  parking: str(500).default(''),
  power: str(300).default(''),
  hospital: z
    .object({ name: str(150).default(''), address: str(400).default(''), phone: str(40).default('') })
    .default({ name: '', address: '', phone: '' }),
});

export const shootDaySchema = z.object({
  dayNumber: z.number().int().min(1).max(999),
  date: dateStr.default(''),
  locationId: z.string().nullable().default(null),
  unitCall: timeStr.default(''),
  shootStart: timeStr.default(''),
  lunch: timeStr.default(''),
  wrap: timeStr.default(''),
  notes: str(2000).default(''),
});

export const shootDaySceneSchema = z.object({
  startTime: timeStr.optional(),
  endTime: timeStr.optional(),
  notes: str(1000).optional(),
  castIds: z.array(z.string()).max(100).optional(),
});

export const arrangeSchema = z.object({
  days: z.array(z.object({ id: z.string(), sceneIds: z.array(z.string()).max(500) })).max(500),
});

export const shootDayCastSchema = z.object({
  characterId: z.string(),
  pickup: timeStr.default(''),
  makeup: timeStr.default(''),
  onSet: timeStr.default(''),
  notes: str(500).default(''),
});

const hospital = z.object({ name: str(150), address: str(400), phone: str(40) });
export const callSheetDataSchema = z.object({
  production: z.object({
    title: str(150),
    director: str(80),
    producer: str(80),
    dayNumber: z.number().int().min(0).max(999),
    totalDays: z.number().int().min(0).max(999),
    date: dateStr,
  }),
  times: z.object({ crewCall: timeStr, shootingCall: timeStr, lunch: timeStr, wrap: timeStr }),
  locations: z
    .array(
      z.object({
        name: str(150),
        address: str(500),
        mapUrl: url,
        parking: str(500),
        lat: z.number().nullable().default(null),
        lng: z.number().nullable().default(null),
        hospital,
      }),
    )
    .max(20),
  emergencyContacts: z.array(z.object({ name: str(80), phone: str(40) })).max(20),
  weather: z
    .object({ tempMin: z.number(), tempMax: z.number(), rain: z.number(), sunrise: timeStr, sunset: timeStr })
    .nullable(),
  scenes: z
    .array(
      z.object({
        number: str(20),
        intExt: str(12),
        location: str(150),
        dayNight: str(30),
        description: str(500),
        pages: str(12),
        cast: str(100),
      }),
    )
    .max(200),
  cast: z
    .array(
      z.object({
        id: str(60),
        userId: z.string().nullable().default(null),
        number: str(6),
        actor: str(80),
        character: str(80),
        email: str(200),
        phone: str(40),
        pickup: timeStr,
        makeup: timeStr,
        wardrobe: timeStr,
        onSet: timeStr,
        remarks: str(300),
      }),
    )
    .max(200),
  crew: z
    .array(
      z.object({
        id: str(60),
        userId: z.string().nullable().default(null),
        name: str(80),
        department: str(60),
        role: str(60),
        callTime: timeStr,
        phone: str(40),
        email: str(200),
      }),
    )
    .max(300),
  shots: z
    .array(z.object({ scene: str(10), shot: str(10), size: str(20), description: str(500) }))
    .max(500)
    .default([]),
  requirements: z.object({
    props: str(2000),
    costumes: str(2000),
    equipment: str(2000),
    vehicles: str(2000),
    catering: str(2000),
  }),
  notes: str(4000),
  safetyNotes: str(4000),
});
export type CallSheetData = z.infer<typeof callSheetDataSchema>;

export const emptyCallSheet = (): CallSheetData => ({
  production: { title: '', director: '', producer: '', dayNumber: 1, totalDays: 1, date: '' },
  times: { crewCall: '06:00', shootingCall: '07:00', lunch: '13:00', wrap: '18:00' },
  locations: [],
  emergencyContacts: [],
  weather: null,
  scenes: [],
  cast: [],
  crew: [],
  shots: [],
  requirements: { props: '', costumes: '', equipment: '', vehicles: '', catering: '' },
  notes: '',
  safetyNotes: '',
});

export const SHOT_SIZES = ['EWS', 'WS', 'FS', 'MS', 'MCU', 'CU', 'ECU', 'OTS', 'POV', 'Insert', 'Two-shot', 'Drone'];
export const SHOT_ANGLES = ['Eye level', 'High', 'Low', 'Overhead', 'Dutch'];
export const SHOT_MOVEMENTS = ['Static', 'Pan', 'Tilt', 'Dolly', 'Track', 'Gimbal', 'Handheld', 'Crane', 'Zoom', 'Drone'];
export const SHOT_SOUND = ['Sync', 'MOS'];
export const SHOT_STATUSES = ['PLANNED', 'SHOT', 'DROPPED'] as const;

export const shotSchema = z.object({
  sceneId: z.string().nullable().default(null),
  shootDayId: z.string().nullable().default(null),
  shotNumber: str(10).default(''),
  size: str(20).default(''),
  angle: str(20).default(''),
  movement: str(20).default(''),
  lens: str(40).default(''),
  equipment: str(100).default(''),
  frameRate: str(20).default('24'),
  description: str(1000).default(''),
  sound: str(10).default('Sync'),
  estMinutes: z.number().int().min(0).max(1440).default(30),
  status: z.enum(SHOT_STATUSES).default('PLANNED'),
});

export const frameSchema = z.object({
  sceneId: z.string().nullable().default(null),
  shotId: z.string().nullable().default(null),
  description: str(2000).default(''),
  dialogue: str(2000).default(''),
  cameraSize: str(20).default(''),
  cameraAngle: str(20).default(''),
  cameraMovement: str(20).default(''),
  durationSec: z.number().min(0.5).max(600).default(3),
  notes: str(1000).default(''),
  soundCue: str(500).default(''),
});

export const commentSchema = z.object({
  body: req(2000),
  markId: str(40).optional(),
  quote: str(300).optional(),
  parentId: z.string().optional(),
});

/** Make a fully optional patch schema without applying defaults for omitted keys. */
export function patchOf<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  const shape = Object.fromEntries(
    Object.entries(schema.shape).map(([k, v]) => {
      const inner = v instanceof z.ZodDefault ? (v.def.innerType as z.ZodType) : (v as z.ZodType);
      return [k, inner.optional()];
    }),
  );
  return z.object(shape) as unknown as z.ZodType<Partial<z.infer<z.ZodObject<T>>>>;
}
