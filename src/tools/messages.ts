import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { confirmField, defineTool, fail, json, text, ts, type Ctx } from './kit.js';
import { htmlToText } from '../util/html.js';

export function register(server: McpServer, ctx: Ctx) {
  defineTool(server, ctx, {
    name: 'aules_notifications',
    title: 'Aules notifications',
    kind: 'read',
    description:
      'My Aules notifications (grades posted, new forum posts, assignment reminders...), newest first.',
    input: {
      unread_only: z.boolean().default(false),
      limit: z.number().int().min(1).max(50).default(15),
    },
    handler: async ({ unread_only, limit }, c) => {
      const userid = await c.client.userId();
      const r = await c.client.call<{
        notifications: Array<{
          id: number;
          subject: string;
          fullmessage: string;
          timecreated: number;
          read: boolean;
          contexturl?: string;
        }>;
        unreadcount: number;
      }>('message_popup_get_popup_notifications', {
        useridto: userid,
        newestfirst: 1,
        limit,
        offset: 0,
      });
      const items = r.notifications.filter((n) => !unread_only || !n.read);
      return json({
        unread: r.unreadcount,
        items: items.map((n) => ({
          id: n.id,
          subject: n.subject,
          text: htmlToText(n.fullmessage).slice(0, 500),
          when: ts(c, n.timecreated),
          read: n.read,
          url: n.contexturl,
        })),
      });
    },
  });

  defineTool(server, ctx, {
    name: 'aules_list_conversations',
    title: 'My message conversations',
    kind: 'read',
    description:
      'List my private/group message conversations with the last message and unread state.',
    input: { limit: z.number().int().min(1).max(50).default(15) },
    handler: async ({ limit }, c) => {
      const userid = await c.client.userId();
      const r = await c.client.call<{
        conversations: Array<{
          id: number;
          name: string;
          type: number;
          isread: boolean;
          unreadcount: number | null;
          members: Array<{ id: number; fullname: string }>;
          messages: Array<{ text: string; timecreated: number; useridfrom: number }>;
        }>;
      }>('core_message_get_conversations', { userid, limitfrom: 0, limitnum: limit });
      return json(
        r.conversations.map((v) => ({
          conversation_id: v.id,
          name: v.name || v.members.map((m) => m.fullname).join(', '),
          with: v.members.map((m) => ({ user_id: m.id, name: m.fullname })),
          unread: v.unreadcount ?? 0,
          last: v.messages[0]
            ? {
                text: htmlToText(v.messages[0].text).slice(0, 200),
                when: ts(c, v.messages[0].timecreated),
                mine: v.messages[0].useridfrom === userid,
              }
            : null,
        })),
      );
    },
  });

  defineTool(server, ctx, {
    name: 'aules_get_conversation',
    title: 'Read a conversation',
    kind: 'read',
    description: 'Read the messages of a conversation, oldest to newest.',
    input: {
      conversation_id: z.number().int(),
      limit: z.number().int().min(1).max(100).default(30),
    },
    handler: async ({ conversation_id, limit }, c) => {
      const userid = await c.client.userId();
      const r = await c.client.call<{
        members: Array<{ id: number; fullname: string }>;
        messages: Array<{ id: number; useridfrom: number; text: string; timecreated: number }>;
      }>('core_message_get_conversation_messages', {
        currentuserid: userid,
        convid: conversation_id,
        limitnum: limit,
        newest: 1,
      });
      const names = new Map(r.members.map((m) => [m.id, m.fullname]));
      return json(
        r.messages.map((m) => ({
          from: m.useridfrom === userid ? 'me' : (names.get(m.useridfrom) ?? m.useridfrom),
          when: ts(c, m.timecreated),
          text: htmlToText(m.text),
        })),
      );
    },
  });

  defineTool(server, ctx, {
    name: 'aules_search_people',
    title: 'Search people to message',
    kind: 'read',
    description:
      'Search users (e.g. a teacher by name) to get their user_id for aules_send_message.',
    input: { query: z.string().min(2) },
    handler: async ({ query }, c) => {
      const userid = await c.client.userId();
      const r = await c.client.call<{
        contacts: Array<{ id: number; fullname: string }>;
        noncontacts: Array<{ id: number; fullname: string }>;
      }>('core_message_message_search_users', { userid, search: query, limitnum: 15 });
      return json([
        ...r.contacts.map((u) => ({ user_id: u.id, name: u.fullname, contact: true })),
        ...r.noncontacts.map((u) => ({ user_id: u.id, name: u.fullname, contact: false })),
      ]);
    },
  });

  defineTool(server, ctx, {
    name: 'aules_send_message',
    title: 'Send a private message',
    kind: 'write',
    irreversible: true,
    description:
      'Send a private message to a user (or into an existing conversation). Show the exact text and recipient to the user and only call with confirm=true after explicit approval.',
    input: {
      user_id: z.number().int().optional(),
      conversation_id: z.number().int().optional(),
      message: z.string().min(1).max(4000),
      confirm: confirmField,
    },
    handler: async ({ user_id, conversation_id, message, confirm }, c) => {
      if (!user_id && !conversation_id) return fail('Provide user_id or conversation_id.');
      if (!confirm)
        return text(
          `PREVIEW: would send to ${user_id ? `user ${user_id}` : `conversation ${conversation_id}`}:\n\n${message}\n\nAsk the user to approve, then call again with confirm=true.`,
        );
      if (conversation_id) {
        const r = await c.client.call('core_message_send_messages_to_conversation', {
          conversationid: conversation_id,
          messages: [{ text: message, textformat: 0 }],
        });
        return json({ sent: true, result: r });
      }
      const r = await c.client.call<Array<{ msgid: number; errormessage?: string }>>(
        'core_message_send_instant_messages',
        { messages: [{ touserid: user_id, text: message, textformat: 0 }] },
      );
      if (r[0]?.errormessage) return fail(r[0].errormessage);
      return json({ sent: true, message_id: r[0]?.msgid });
    },
  });

  defineTool(server, ctx, {
    name: 'aules_mark_notifications_read',
    title: 'Mark all notifications as read',
    kind: 'write',
    description: 'Mark all my Aules notifications as read.',
    input: {},
    handler: async (_a, c) => {
      await c.client.call('core_message_mark_all_notifications_as_read', {
        useridto: await c.client.userId(),
      });
      return json({ done: true });
    },
  });
}
