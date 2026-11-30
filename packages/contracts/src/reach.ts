/**
 * ------------------------------------------------------------------
 *  Title    |  Reach: the folders a notebook can reach
 *  Ref      |  RP2b · RP2b · DESIGN §4.1
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A notebook has one main folder (the project folder) and
 *           |  may have linked ones, each read only or read and write.
 *           |  NVX Ancile works out which folders a notebook needs from
 *           |  what the person does, and offers the link; it never asks
 *           |  anyone to set scope by hand.
 *  How      |  A LinkedFolder is a stored link. A ReachOffer is one
 *           |  proposed link waiting for a yes (or already answered).
 *           |  The tier (Manual, Balanced, Auto) decides whether an
 *           |  offer shows a card, links on its own, or links and
 *           |  takes a snapshot first (`how`).
 *  Note     |  Paths are device-only: they are read for a decision and
 *           |  never put in a log line, an event or a Sync record.
 *           |  Reach only ever widens from the person's own words,
 *           |  actions or code (`LinkOrigin`); an offer from a web
 *           |  page, a file's instructions or a tool's output is
 *           |  refused (`reach.not_yours_to_widen`).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** What the notebook may do in a linked folder. */
export const LinkMode = z.enum(['read', 'write']);
export type LinkMode = z.infer<typeof LinkMode>;

/**
 * Where an offer came from. Every origin is the person's own: `drag` (a file dropped in), `claude_code` (Claude
 * Code opened in a folder), `message` (a folder or repository named in the person's own message), `code` (what
 * the person's own project points at), `download` ("the file I just downloaded"), `blocked` (a tool could not
 * reach a folder the person already has), `manual` (the person chose the folder).
 */
export const LinkOrigin = z.enum(['drag', 'claude_code', 'message', 'code', 'download', 'blocked', 'manual']);
export type LinkOrigin = z.infer<typeof LinkOrigin>;

/** Who wrote the text or made the action an offer is built on. Only `person` and `own_code` may widen reach. */
export const LinkSource = z.enum(['person', 'own_code', 'web', 'file', 'tool']);
export type LinkSource = z.infer<typeof LinkSource>;

export const LinkedFolder = z.object({
  id: z.string(),
  notebook_id: z.string(),
  path: z.string(),
  label: z.string(),
  mode: LinkMode,
  origin: LinkOrigin,
  created_at: z.string(),
});
export type LinkedFolder = z.infer<typeof LinkedFolder>;

/** What the tier did with an offer: showed a card, linked at once (read), asked once more (write), or linked with a snapshot. */
export const OfferHow = z.enum(['card', 'linked_read', 'ask_write', 'linked_write']);
export type OfferHow = z.infer<typeof OfferHow>;

export const OfferState = z.enum(['offered', 'linked', 'declined']);
export type OfferState = z.infer<typeof OfferState>;

export const ReachOffer = z.object({
  id: z.string(),
  notebook_id: z.string(),
  thread_id: z.string().nullable(),
  path: z.string(),
  label: z.string(),
  mode: LinkMode,
  origin: LinkOrigin,
  /** One plain line: "You named payments-api in your message." */
  reason: z.string(),
  how: OfferHow,
  state: OfferState,
  created_at: z.string(),
});
export type ReachOffer = z.infer<typeof ReachOffer>;

/** The one-tap fix for a blocked reach: the sentence, and the offer behind its button. */
export const BlockedReach = z.object({
  text: z.string(),
  offer: ReachOffer.nullable(),
  /** The path is inside a folder the person already has (so the sentence is about a folder they could link). */
  known: z.boolean(),
});
export type BlockedReach = z.infer<typeof BlockedReach>;

export const NotebookFolders = z.object({
  notebook_id: z.string(),
  main: z.object({ path: z.string(), label: z.string() }).nullable(),
  linked: z.array(LinkedFolder),
  offers: z.array(ReachOffer),
  /** The folder this thread can always write; absent when there is no thread. */
  scratch: z.string().nullable(),
});
export type NotebookFolders = z.infer<typeof NotebookFolders>;

/** POST /notebooks/:id/folders/link: the person links a folder (an answer to an offer, or a chosen folder). */
export const LinkFolderRequest = z.object({
  path: z.string().min(1),
  mode: LinkMode.default('read'),
  origin: LinkOrigin.default('manual'),
});
export type LinkFolderRequest = z.infer<typeof LinkFolderRequest>;

/** POST /reach/suggest: the person's own message, and the files they dropped in. */
export const SuggestReachRequest = z.object({
  notebook_id: z.string(),
  thread_id: z.string().nullable().optional(),
  text: z.string().max(20_000).optional(),
  dropped: z.array(z.string()).max(20).optional(),
  /** The folder Claude Code was opened in for this thread. */
  claude_code_cwd: z.string().optional(),
});
export type SuggestReachRequest = z.infer<typeof SuggestReachRequest>;

export const SuggestReachResponse = z.object({
  offers: z.array(ReachOffer),
  /** The message talks about a file the person just downloaded: ask whether to look in Downloads. */
  download: z.boolean(),
});
export type SuggestReachResponse = z.infer<typeof SuggestReachResponse>;

/** POST /reach/blocked: a tool could not reach `path`. */
export const BlockedReachRequest = z.object({
  notebook_id: z.string(),
  thread_id: z.string().nullable().optional(),
  run_id: z.string().nullable().optional(),
  path: z.string().min(1),
  write: z.boolean().optional(),
});
export type BlockedReachRequest = z.infer<typeof BlockedReachRequest>;

/** POST /reach/offers/:id/answer */
export const AnswerOfferRequest = z.object({
  answer: z.enum(['yes', 'no']),
  /** Link read and write when the offer was for a read (the person widens it on the card). */
  mode: LinkMode.optional(),
});
export type AnswerOfferRequest = z.infer<typeof AnswerOfferRequest>;

/** POST /reach/downloads/find: "the file I just downloaded". Downloads is read only after `agreed`. */
export const FindDownloadRequest = z.object({
  notebook_id: z.string(),
  agreed: z.boolean(),
  /** A word of the file's name, when the person said one. */
  hint: z.string().max(200).optional(),
});
export type FindDownloadRequest = z.infer<typeof FindDownloadRequest>;

export const DownloadCandidate = z.object({
  name: z.string(),
  size: z.number(),
  modified_at: z.string(),
});
export type DownloadCandidate = z.infer<typeof DownloadCandidate>;

export const FindDownloadResponse = z.object({
  /** False until the person agrees: nothing was read. */
  looked: z.boolean(),
  candidates: z.array(DownloadCandidate),
});
export type FindDownloadResponse = z.infer<typeof FindDownloadResponse>;

/** POST /reach/downloads/bring-in: copy one file from Downloads into the notebook's folder. */
export const BringInRequest = z.object({
  notebook_id: z.string(),
  /** The thread whose scratch folder takes the file when the notebook has no project folder. */
  thread_id: z.string().nullable().optional(),
  name: z.string().min(1),
});
export type BringInRequest = z.infer<typeof BringInRequest>;

export const BringInResponse = z.object({
  /** Where the copy is, relative to the folder it landed in. */
  relative_path: z.string(),
  folder: z.enum(['project', 'scratch']),
});
export type BringInResponse = z.infer<typeof BringInResponse>;

/** How long a scratch folder stays after its thread was last used, by tier (days; null: until the person clears it). */
export const SCRATCH_KEEP_DAYS = { manual: null, balanced: 14, auto: 3 } as const;
