import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { confirmField, courseIdField, defineTool, fail, json, text, ts, type Ctx } from './kit.js';
import { htmlToText } from '../util/html.js';
import { mapLimit } from '../util/semaphore.js';

interface RawForum {
  id: number;
  course: number;
  cmid: number;
  name: string;
  type: string;
  intro: string;
  numdiscussions?: number;
  unreadpostscount?: number;
  cancreatediscussions?: boolean;
}
interface RawDiscussionEntry {
  id: number;
  discussion: number;
  name: string;
  subject: string;
  timemodified: number;
  created: number;
  userfullname: string;
  numreplies: number;
  numunread?: number;
  pinned: boolean;
  message: string;
}

async function inProgressIds(c: Ctx): Promise<number[]> {
  const r = await c.client.call<{ courses: Array<{ id: number }> }>(
    'core_course_get_enrolled_courses_by_timeline_classification',
    { classification: 'inprogress', limit: 0 },
  );
  return r.courses.map((x) => x.id);
}

export function register(server: McpServer, ctx: Ctx) {
  defineTool(server, ctx, {
    name: 'aules_list_forums',
    title: 'List forums',
    kind: 'read',
    description:
      'List forums of a course (or all courses in progress) with unread counts. The "news" type forum holds teacher announcements (Anuncis).',
    input: { course_id: z.number().int().optional() },
    handler: async ({ course_id }, c) => {
      const ids = course_id ? [course_id] : await inProgressIds(c);
      const f = await c.client.call<RawForum[]>('mod_forum_get_forums_by_courses', {
        courseids: ids,
      });
      return json(
        f.map((x) => ({
          id: x.id,
          cmid: x.cmid,
          course_id: x.course,
          name: x.name,
          type: x.type,
          discussions: x.numdiscussions,
          unread: x.unreadpostscount,
          canPost: x.cancreatediscussions,
        })),
      );
    },
  });

  defineTool(server, ctx, {
    name: 'aules_list_discussions',
    title: 'List discussions of a forum',
    kind: 'read',
    description: 'List the discussion threads of a forum, newest activity first.',
    input: {
      forum_id: z.number().int(),
      page: z.number().int().min(0).default(0),
      per_page: z.number().int().min(1).max(50).default(15),
    },
    handler: async ({ forum_id, page, per_page }, c) => {
      const r = await c.client.call<{ discussions: RawDiscussionEntry[] }>(
        'mod_forum_get_forum_discussions',
        { forumid: forum_id, sortorder: -1, page, perpage: per_page },
      );
      return json(
        r.discussions.map((d) => ({
          discussion_id: d.discussion,
          subject: d.subject || d.name,
          author: d.userfullname,
          created: ts(c, d.created),
          lastActivity: ts(c, d.timemodified),
          replies: d.numreplies,
          unread: d.numunread,
          pinned: d.pinned,
          preview: htmlToText(d.message).slice(0, 300),
        })),
      );
    },
  });

  defineTool(server, ctx, {
    name: 'aules_get_discussion',
    title: 'Read a forum discussion',
    kind: 'read',
    description: 'Read all posts of a forum discussion thread, oldest first.',
    input: { discussion_id: z.number().int() },
    handler: async ({ discussion_id }, c) => {
      const r = await c.client.call<{
        posts: Array<{
          id: number;
          subject: string;
          message: string;
          timecreated: number;
          author?: { fullname: string };
          parentid?: number;
          hasparent?: boolean;
        }>;
      }>('mod_forum_get_discussion_posts', {
        discussionid: discussion_id,
        sortby: 'created',
        sortdirection: 'ASC',
      });
      return json(
        r.posts.map((p) => ({
          post_id: p.id,
          replyTo: p.parentid || undefined,
          author: p.author?.fullname,
          when: ts(c, p.timecreated),
          subject: p.subject,
          text: htmlToText(p.message),
        })),
      );
    },
  });

  defineTool(server, ctx, {
    name: 'aules_recent_announcements',
    title: 'Latest teacher announcements (all courses)',
    kind: 'read',
    description:
      'Newest announcements from the "Anuncis/Avisos" (news) forum of every course in progress. Good for "is there anything new?".',
    input: { per_course: z.number().int().min(1).max(10).default(3) },
    handler: async ({ per_course }, c) => {
      const ids = await inProgressIds(c);
      const forums = (
        await c.client.call<RawForum[]>('mod_forum_get_forums_by_courses', { courseids: ids })
      ).filter((f) => f.type === 'news');
      const rows = await mapLimit(forums, 5, async (f) => {
        const r = await c.client.call<{ discussions: RawDiscussionEntry[] }>(
          'mod_forum_get_forum_discussions',
          { forumid: f.id, sortorder: -1, page: 0, perpage: per_course },
        );
        return r.discussions.map((d) => ({
          course_id: f.course,
          forum_id: f.id,
          discussion_id: d.discussion,
          subject: d.subject || d.name,
          author: d.userfullname,
          date: ts(c, d.created),
          text: htmlToText(d.message).slice(0, 800),
          _t: d.created,
        }));
      });
      return json(
        rows
          .flat()
          .sort((a, b) => b._t - a._t)
          .map(({ _t, ...x }) => x),
      );
    },
  });

  defineTool(server, ctx, {
    name: 'aules_forum_reply',
    title: 'Reply to a forum post',
    kind: 'write',
    irreversible: true,
    description:
      'Post a reply to a forum post (public to the course!). Show the exact text to the user and only call with confirm=true after explicit approval.',
    input: {
      post_id: z.number().int().describe('Post to reply to (from aules_get_discussion).'),
      subject: z.string().default('Re:'),
      message: z.string().min(1),
      confirm: confirmField,
    },
    handler: async ({ post_id, subject, message, confirm }, c) => {
      if (!confirm)
        return text(
          `PREVIEW: would publish a reply to post ${post_id} with subject "${subject}":\n\n${message}\n\nAsk the user to approve, then call again with confirm=true.`,
        );
      const r = await c.client.call<{ postid?: number; warnings?: unknown[] }>(
        'mod_forum_add_discussion_post',
        { postid: post_id, subject, message },
      );
      if (!r.postid) return fail(`Aules refused: ${JSON.stringify(r.warnings)}`);
      return json({ posted: true, post_id: r.postid });
    },
  });
}
