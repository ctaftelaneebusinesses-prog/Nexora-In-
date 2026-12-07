import type { Access, Act, BeatColor, CallSheetData, ContactCategory, DocKind, IntExt } from '@nexora/shared';

export interface User { id: string; name: string; email: string; phone: string }
export interface Workspace { id: string; name: string; timezone: string }
export interface Me { user: User; workspace: Workspace | null }

export interface Person { id: string; name: string; email: string; permission?: string }

export interface Project {
  id: string; title: string; type: string; logline: string; genre: string; language: string;
  director: string; producer: string; coverUrl: string | null; status: string; updatedAt: string;
}
export interface ProjectCard extends Project { permission: string; people: Person[]; workspaceName?: string }
export interface DocSummary { id: string; title: string; kind: DocKind; updatedAt: string }
export interface ProjectDetail extends Project {
  timezone: string; access: Access | null; documents: DocSummary[]; people: Person[];
}

export interface ShareMember {
  userId: string; name: string; email: string; department: string; status: string;
  permission: 'VIEW' | 'EDIT' | null; canExport: boolean;
}

export interface Scene {
  id: string; documentId: string; number: number; heading: string; intExt: IntExt; locationText: string;
  timeOfDay: string; synopsis: string; pageLength: number; characters: string[]; locationId: string | null;
  blockId: string;
}

export interface Character { id: string; name: string; actorUserId: string | null; actorName: string; phone: string; email: string }
export interface Contact {
  id: string; userId: string | null; name: string; department: string; role: string; phone: string; email: string;
  category: ContactCategory; notes: string;
}
export interface SceneRef { number: number; heading: string; documentId: string; blockId: string }
export interface CastCrew {
  contacts: Contact[];
  characters: { id: string; name: string; contactId: string | null; scenes: SceneRef[]; days: { id: string; dayNumber: number; date: string }[] }[];
}
export interface BeatScene extends SceneRef { id: string; page: number }
export interface Beat {
  id: string; title: string; description: string; color: BeatColor; page: number | null; span: number; order: number;
  documentId: string | null; blockId: string | null; scene: BeatScene | null;
}
export interface BeatSheetData { acts: Act[]; beats: Beat[]; scenes: BeatScene[]; screenplays: { id: string; title: string }[] }
export interface SceneLink extends SceneRef {
  sceneId: string; locationText: string; location: { id: string; name: string } | null;
  cast: { character: string; actor: string }[];
  days: { id: string; dayNumber: number; date: string; callSheets: { id: string; version: number; status: string }[] }[];
  shots: { id: string; shotNumber: string; size: string; description: string; status: string }[];
  frames: { id: string; thumbUrl: string }[];
  beats: { id: string; title: string }[];
}
export interface DirectoryEntry { userId: string; name: string; email: string; phone: string; department: string }

export interface Photo { id: string; url: string; thumbUrl: string; order: number }
export interface Location {
  id: string; name: string; type: string; address: string; lat: number | null; lng: number | null; mapUrl: string;
  contactName: string; contactPhone: string; permitStatus: string; availability: { from: string; to: string }[];
  rent: string; notes: string; parking: string; power: string;
  hospital: { name?: string; address?: string; phone?: string };
  photos: Photo[]; scenes?: { id: string; number: number }[];
}

export interface DayScene {
  id: string; sceneId: string; order: number; startTime: string; endTime: string; notes: string;
  castIds: string[]; scene: Scene;
}
export interface DayCast { characterId: string; pickup: string; makeup: string; onSet: string; notes: string }
export interface ShootDay {
  id: string; dayNumber: number; date: string; locationId: string | null; unitCall: string; shootStart: string;
  lunch: string; wrap: string; notes: string; location: Location | null; scenes: DayScene[]; cast: DayCast[];
}
export interface Schedule { days: ShootDay[]; scenes: Scene[]; characters: Character[]; locations: Location[] }

export interface CallSheetSummary {
  id: string; shootDayId: string | null; version: number; status: string; sentAt: string | null; updatedAt: string;
  production: CallSheetData['production']; crewCall: string; recipients: number; confirmed: number; declined: number;
}
export interface Recipient {
  id: string; key: string; name: string; email: string; phone: string; callTime: string; url: string | null;
  status: 'SENT' | 'VIEWED' | 'CONFIRMED' | 'DECLINED'; sentAt: string; viewedAt: string | null; respondedAt: string | null;
}
export interface CallSheet {
  id: string; version: number; status: string; dataJson: CallSheetData; recipients: Recipient[]; editedSinceSent: boolean;
}

export interface Shot {
  id: string; sceneId: string | null; shootDayId: string | null; shotNumber: string; size: string; angle: string;
  movement: string; lens: string; equipment: string; frameRate: string; description: string; sound: string;
  estMinutes: number; status: 'PLANNED' | 'SHOT' | 'DROPPED';
  scene: { id: string; number: number; heading: string } | null;
  frames: { id: string; thumbUrl: string }[];
}

export interface Frame {
  id: string; sceneId: string | null; shotId: string | null; imageUrl: string; thumbUrl: string; order: number;
  description: string; dialogue: string; cameraSize: string; cameraAngle: string; cameraMovement: string;
  durationSec: number; notes: string; soundCue: string;
  scene: { id: string; number: number } | null; shot: { id: string; shotNumber: string } | null;
}

export interface DocumentSettings {
  pageSize: 'A4' | 'LETTER'; sceneNumbers: boolean; revisionMode: boolean; revisionColor: string;
  titlePage: { title?: string; byLine?: string; writtenBy?: string; basedOn?: string; contact?: string; draftDate?: string };
}
export interface DocumentData {
  id: string; projectId: string; projectTitle: string; kind: DocKind; title: string; contentJson: object;
  settings: DocumentSettings; revision: number; access: Access; updatedByName: string; updatedAt: string;
}
export interface CommentRow {
  id: string; markId: string; quote: string; body: string; authorId: string; authorName: string;
  parentId: string | null; resolved: boolean; createdAt: string;
}
