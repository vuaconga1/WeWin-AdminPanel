import type { ZaloDeskMessageDto } from "./realtime-events";

export type DeskPoll = {
  id: number;
  question: string;
  createdAt: number;
  closed: boolean;
  anonymous: boolean;
  hideResults: boolean;
  numVote: number;
  allowMultiChoices: boolean;
  options: { optionId: number; content: string; votes: number; voted: boolean }[];
};

function questionKey(text: string) {
  return text.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export function pollNotice(body: string) {
  const direct = /^Bình chọn #(\d+)(?:\s*:\s*([\s\S]+))?$/iu.exec(body.trim());
  if (direct) return { id: Number(direct[1]), question: direct[2] || "" };
  const match = /(?:^|\s)(?:(?:tham gia|tạo|khóa|kết thúc) (?:cuộc )?bình chọn(?: mới)?|^bình chọn)\s*[:：]\s*([\s\S]+)$/iu.exec(body.trim());
  return match ? { id: null, question: match[1] } : null;
}

type Row = { poll: DeskPoll; notices: ZaloDeskMessageDto[] } | { message: ZaloDeskMessageDto };

// Old phone imports only have a notification and a title. Never guess between
// two polls with the same title, or infer the poll from a regular message.
export function pollTimeline(messages: ZaloDeskMessageDto[], polls: DeskPoll[]): Row[] {
  if (!polls.length) return messages.map(message => ({ message }));
  const byId = new Map(polls.map(p => [p.id, p]));
  const byQuestion = new Map<string, DeskPoll | null>();
  for (const poll of polls) {
    const key = questionKey(poll.question);
    byQuestion.set(key, byQuestion.has(key) ? null : poll);
  }
  const rows: Row[] = [];
  const matched = new Set<number>();
  for (const message of messages) {
    const notice = !message.mediaType && pollNotice(message.body);
    const poll = notice && (notice.id != null
      ? byId.get(notice.id)
      : byQuestion.get(questionKey(notice.question)));
    if (!poll) {
      rows.push({ message });
      continue;
    }
    matched.add(poll.id);
    const last = rows.at(-1);
    if (last && "poll" in last && last.poll.id === poll.id) last.notices.push(message);
    else rows.push({ poll, notices: [message] });
  }
  // Some live poll creations only emit a board event, without a chat message.
  const start = messages.length ? Date.parse(messages[0].sentAt) : 0;
  for (const poll of polls) {
    if (!matched.has(poll.id) && poll.createdAt && poll.createdAt >= start) {
      rows.push({ poll, notices: [] });
    }
  }
  const time = (row: Row) => "message" in row ? Date.parse(row.message.sentAt)
    : row.notices.length ? Date.parse(row.notices[0].sentAt) : row.poll.createdAt;
  return rows.sort((a, b) => time(a) - time(b));
}
