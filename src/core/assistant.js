import { Sparkles } from 'lucide-react';

/**
 * Opening Ask Daybook from anywhere without core importing the assistant module: the
 * module's host (App.jsx → AssistantHost) listens for this event. Since v1.1 there's no
 * permanent button — it's in the sidebar, and a shortcut you can put on the bottom bar.
 */
export const OPEN_ASSISTANT = 'daybook:open-assistant';

export const openAssistant = () => window.dispatchEvent(new Event(OPEN_ASSISTANT));

/** The bottom-bar shortcut, offered next to the modules in Settings → Layout. */
export const ASSISTANT_SHORTCUT = {
  id: 'assistant',
  title: 'Ask Daybook',
  navTitle: 'Ask',
  icon: Sparkles,
  accent: 'var(--gold)',
};
