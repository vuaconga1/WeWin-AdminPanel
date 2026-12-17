import type { WriteAction } from "@/lib/page-access";

export function deskAction(action: string): WriteAction {
  switch (action) {
    case "createReminder": case "createNote": case "createPoll": case "createGroup":
    case "forward": case "addMembers": return "create";
    case "delete": case "undo": case "removeReminder": case "removeMembers":
    case "leave": case "disperse": return "delete";
    default: return "update";
  }
}
