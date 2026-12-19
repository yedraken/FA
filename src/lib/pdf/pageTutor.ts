/**
 * The PDF page tutor's chat, saved per page in the `tutorThreads` store (keyed "pdfpage:<book>:<page>", using the
 * book's content fingerprint so the same file matches on every device). Tutor threads already sync, so the chat
 * follows you between devices and survives restarts.
 */
import { getOne, putOne } from "@/lib/db/qbankDb";
import type { PdfDoc, TutorMessage, TutorThread } from "@/lib/types";
import { notifyStudyProgressChanged } from "./readingProgress";

export interface PageChatMsg {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt?: number;
  savedNote?: boolean;
  savedCard?: boolean;
}

type DocRef = Pick<PdfDoc, "id" | "fingerprint">;

export const pageTutorThreadId = (doc: DocRef, page: number) => `pdfpage:${doc.fingerprint || doc.id}:${page}`;

export function threadToChat(thread: TutorThread | undefined): PageChatMsg[] {
  return (thread?.messages ?? [])
    .filter((m) => !m.hidden)
    .map((m) => ({
      id: m.id,
      role: m.role,
      content: m.content,
      createdAt: m.createdAt,
      ...(m.savedNoteId ? { savedNote: true } : {}),
      ...(m.savedCard ? { savedCard: true } : {}),
    }));
}

export function chatToThread(doc: DocRef, page: number, msgs: PageChatMsg[], now = Date.now()): TutorThread {
  const messages: TutorMessage[] = msgs.map((m, i) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    createdAt: m.createdAt ?? now - (msgs.length - i),
    phase: "post",
    ...(m.savedNote ? { savedNoteId: "saved" } : {}),
    ...(m.savedCard ? { savedCard: true } : {}),
  }));
  return { questionId: pageTutorThreadId(doc, page), messages, updatedAt: now };
}

export async function loadPageTutorChat(doc: DocRef, page: number): Promise<PageChatMsg[]> {
  return threadToChat(await getOne("tutorThreads", pageTutorThreadId(doc, page)));
}

export async function savePageTutorChat(doc: DocRef, page: number, msgs: PageChatMsg[]): Promise<void> {
  await putOne("tutorThreads", chatToThread(doc, page, msgs));
  notifyStudyProgressChanged();
}
