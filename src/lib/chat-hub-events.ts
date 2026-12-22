/** Header tab + button asks the active Chat panel to add an account. */
export const CHAT_ADD_ACCOUNT_EVENT = "wewin-chat-add-account";

export function requestChatAddAccount() {
  window.dispatchEvent(new Event(CHAT_ADD_ACCOUNT_EVENT));
}
