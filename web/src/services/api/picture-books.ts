import { http } from "./request";

export type PictureBookIdea = {
    story: string;
    style: "watercolor" | "clay" | "crayon";
    nickname: string;
    count: 8 | 12;
    original: boolean;
    characters?: { id: string; version: number }[];
    onlySelected?: boolean;
    series?: { bookId: string; version: number; role: string };
};
export type BookStage = "draft" | "writing" | "drawing" | "sample" | "binding" | "ready" | "failed" | "rewriting" | "checking" | "narrating" | "proof";
export function bookRunning(stage?: BookStage) {
    return stage === "writing" || stage === "drawing" || stage === "binding" || stage === "rewriting" || stage === "checking" || stage === "narrating";
}
export type BookWork = { combined?: boolean; action: "finish" | "review" | "narrateBook" | "narratePage"; done: number; total: number; remainingSeconds?: number; budget?: number; remainingBudget?: number };
type BookSummary = { publishedHold?: boolean; work?: BookWork; id: string; title: string; stage: BookStage; version: number; dirty: boolean; revision: number };
export type BookPosition = { version: number; pageId: string; finished: boolean };
type ReadingProgress = BookPosition & { page: number; readAt: string };
export type BookCard = BookSummary & { cover: string; count: number; favorite: boolean; archived: boolean; family: boolean; progress?: ReadingProgress; busy: boolean; completed: number };
export type OrganizeBook = "favorite" | "unfavorite" | "archive" | "unarchive" | "select" | "unselect";
type ReadingPage = { lines?: DialogueLine[]; wordless?: boolean; id: string; text: string; storageKey: string };
export type BookNarrator = { managed?: boolean; previewTitle?: string; previewStorageKey?: string; profileId?: string; id: string; name: string; model: string };
export type BookLineStart = { page: number; line: number; startMs: number };
export type BookAudio = { storageKey: string; durationMs?: number; synthesisRate?: number; startMs?: number };
export type BookNarration = { narrator: BookNarrator; clips: Record<string, BookAudio>; parts?: Record<string, BookAudio[]> };
export type DialogueLine = { end: number; speaker: number; pauseMs?: number };
export type SpeechNote = { status?: "matched" | "different" | "failed" | "unavailable" | "adjusted"; text?: string; issue?: string; confirmed?: boolean; pending?: boolean; other?: BookAudio };
export type TakeAction = { action: "useTake" | "keepTake"; page: number; line: number } | { action: "swapPageTake"; page: number };
export type BookDialogue = { solo?: boolean; voices: string[]; pages: (DialogueLine[] | null)[] };
export type ReadingStyle = { preset: "warm" | "bedtime" | "lively" | "immersive"; narratorRate: number; characterRate: number; roleRates?: number[]; pause?: "short" | "natural" | "long" };
export type ReadingBook = { readingStyle?: ReadingStyle; narration?: BookNarration; id: string; title: string; format: number; version: number; language: string; pages: ReadingPage[]; progress?: ReadingProgress };
export type ReviewSeverity = "critical" | "major" | "minor";
export type DraftPage = ReadingPage & {
    scene: string;
    previousStorageKey?: string;
    checkImage?: boolean;
    safetyHold?: boolean;
    cast?: string[] | null;
    props?: { name: string; holder: string; state: string; visible: boolean }[];
    proposal?: string;
    review?: { issue: string; suggestion: string; severity?: ReviewSeverity; kept?: boolean };
    notice?: string;
};
export type BookDraft = BookSummary & {
    imageRoute?: string;
    speechNotes?: Record<string, SpeechNote>;
    pageTakes?: Record<string, { lines: DialogueLine[]; parts: BookAudio[] }>;
    plannedNarrator?: string;
    readingStyle?: ReadingStyle;
    dialogue?: BookDialogue;
    narration?: BookNarration;
    family?: boolean;
    archived?: boolean;
    idea: PictureBookIdea;
    profiles?: RoleProfile[];
    roles?: { name: string; look: string }[];
    pages: DraftPage[];
    page: number;
    error?: string;
    spent: number;
};
export type RewriteTone = "short" | "playful" | "bedtime" | "interactive";
export type BookProduction = { review: boolean } & ({ mode: "read" } | { mode: "single" | "cast"; narratorId: string; audition: boolean; style: ReadingStyle; dialogue?: BookDialogue });
export type BookAction = {
    emphasizeEnding?: boolean;
    imageRoute?: string;
    coverOnly?: boolean;
    starts?: BookLineStart[];
    production?: BookProduction;
    startMs?: number;
    readingStyle?: ReadingStyle;
    line?: number;
    replacePending?: boolean;
    splitAt?: number[];
    multi?: boolean;
    dialogue?: BookDialogue;
    narratorId?: string;
    action:
        | OrganizeBook
        | "saveReadingStyle"
        | TakeAction["action"]
        | "setLineStart"
        | "setLineStarts"
        | "saveDialogue"
        | "narratePage"
        | "narrateBook"
        | "sample"
        | "voiceSample"
        | "finish"
        | "redraw"
        | "publish"
        | "edit"
        | "restore"
        | "rewrite"
        | "review"
        | "accept"
        | "dismiss"
        | "keep"
        | "reopen"
        | "repair"
        | "wordless"
        | "checked"
        | "keepSelected";
    revision: number;
    page?: number;
    pages?: number[];
    text?: string;
    maxCost?: number;
    tone?: RewriteTone;
    pauseBeforePublish?: boolean;
};
export type BookQuote = {
    imageRoute?: string;
    imagePixels?: string;
    imageRoutes?: { id: string; label: string; priceLabel?: string }[];
    speechLines?: { line: number; text: string; amount: number }[];
    reviewAmount?: number;
    audioAmount?: number;
    auditionPage?: number;
    audioSegments?: number;
    audioPages?: number;
    amount: number;
    images: number;
    remaining: number;
    checks?: number;
};

export type CharacterLink = { id: string; versionId: string };
export type RoleLinkChange = { characterLink: CharacterLink };
export type RoleProfile = {
    speechVoiceId?: string;
    speechVoiceName?: string;
    variants?: Partial<Record<PictureBookIdea["style"], { storageKey: string }>>;
    voiceProfileId?: string;
    voiceName?: string;
    name: string;
    look: string;
    traits: string;
    relations: string;
    style: PictureBookIdea["style"];
    storageKey: string;
};
export type RoleCard = {
    voiceVersionId?: string;
    characterLink: CharacterLink;
    profileId: string;
    disabled: boolean;
    id: string;
    revision: number;
    version: number;
    profile: RoleProfile;
    source?: PictureBookIdea["series"];
    suggestion?: RoleProfile;
    stage: "writing" | "drawing" | "ready" | "failed";
    error?: string;
    spent: number;
    books?: { id: string; title: string }[];
};
export type RoleJob = "portrait" | "profile";
const roleBase = "/picture-book-roles";
export function listRoles(signal: AbortSignal) {
    return http.get<RoleCard[]>(roleBase, { signal });
}
export function saveRole(profile: RoleProfile, role?: RoleCard, change?: RoleLinkChange) {
    return role
        ? http.put<RoleCard>(roleBase + "/" + encodeURIComponent(role.id), { profile, revision: role.revision, voiceVersionId: change?.characterLink.versionId ?? role.voiceVersionId, ...change })
        : http.post<RoleCard>(roleBase, { profile, voiceVersionId: change?.characterLink.versionId, ...change });
}
export function setRoleEnabled(role: RoleCard, enabled: boolean) {
    return http.put<RoleCard>(roleBase + "/" + encodeURIComponent(role.id), { revision: role.revision, enabled });
}
export function importRole(source: NonNullable<PictureBookIdea["series"]>) {
    return http.post<RoleCard>(roleBase, { source });
}
export function quoteRole(role: RoleCard, action: RoleJob) {
    return http.post<BookQuote>(roleBase + "/" + encodeURIComponent(role.id) + "/quote", { revision: role.revision, action });
}
export function generateRole(role: RoleCard, action: RoleJob, maxCost: number) {
    return http.post<RoleCard>(roleBase + "/" + encodeURIComponent(role.id) + "/actions", { revision: role.revision, action, maxCost });
}

const base = "/picture-books";
export function listBookNarrators(signal: AbortSignal, previews = false) {
    return http.get<BookNarrator[]>(base + "/narrators", { signal, params: previews ? { previews: true } : undefined });
}
const path = (id: string) => base + "/" + encodeURIComponent(id);

export function listBooks(published: boolean, signal: AbortSignal, family = false) {
    return http.get<BookCard[]>(base, { params: { published, family }, signal });
}
export function startBook(idea: PictureBookIdea) {
    return http.post<BookDraft>(base, idea);
}
export type BookCopy = { mode: "copy" } | { mode: "restyle"; style: PictureBookIdea["style"] } | { mode: "replan"; story: string; original: boolean };
export function copyBook(id: string, revision: number, options: BookCopy) {
    return http.post<BookDraft>(path(id) + "/copies", { revision, ...options });
}
export function getBook(id: string, signal: AbortSignal) {
    return http.get<BookDraft>(path(id), { signal });
}
export function readBook(id: string, signal: AbortSignal, family = false) {
    return http.get<ReadingBook>(path(id) + "/read", { signal, params: { family } });
}
export function saveBookPosition(id: string, position: BookPosition) {
    return http.put<ReadingProgress>(path(id) + "/progress", position);
}
export function checkBookSpeech(id: string, revision: number, page: number, line: number, signal: AbortSignal) {
    return http.post<{ available: false } | { available: true; text: string; issue?: string; minor?: boolean }>(path(id) + "/speech-check", { revision, page, line }, { signal, timeout: 65000 });
}
export function quoteBook(id: string, action: BookAction, signal?: AbortSignal) {
    return http.post<BookQuote>(path(id) + "/quote", action, { signal });
}
export function updateBook(id: string, action: BookAction) {
    return http.post<BookDraft>(path(id) + "/actions", action);
}
export function deleteBook(id: string) {
    return http.delete("/assets/" + encodeURIComponent(id));
}
