// actor.js — the log's server side: takes a picture with its story, keeps both, and says what is being worked on
const db = use('db'), files = use('files'), { Buffer } = use('buffer');
const text = (x, max) => String(x == null ? '' : x).slice(0, max);
const KINDS = { jpeg: ['/9j/', 'image/jpeg'], png: ['iVBORw0KGgo', 'image/png'], webp: ['UklGR', 'image/webp'] };

defineActor({
  setup() { if (!db.doc('meta/info').get().exists) db.doc('meta/info').set({ title: 'Griddle log', now: '', at: 0 }); },
  actions: {
    add: {
      requires: 'admin',
      run(ctx, a) {
        const title = text(a.title, 160).trim(); if (!title) ctx.fail('invalid_argument', 'a post needs a title');
        const id = ctx.now.toString(36) + Math.random().toString(36).slice(2, 5), post = { title, note: text(a.note, 4000), tags: (a.tags || []).map(t => text(t, 24)).slice(0, 8), facts: (a.facts || []).map(f => text(f, 80)).slice(0, 12), at: ctx.now };
        if (a.image) {
          const b64 = String(a.image).replace(/\s+/g, ''), kind = Object.values(KINDS).find(k => b64.startsWith(k[0])); if (!kind) ctx.fail('invalid_argument', 'the image must be a JPEG, PNG or WebP, as base64');
          let hex = ''; for (let i = 0; i < 32; i++) hex += Math.floor(Math.random() * 16).toString(16);
          post.image = 'a' + hex; files.write(post.image, Buffer.from(b64, 'base64'), { zone: 'assets', type: kind[1] });
          post.w = Number(a.w) || 0; post.h = Number(a.h) || 0;
        }
        db.doc('posts/' + id).set(post); return { id, image: post.image || '' };
      },
    },
    list: { requires: 'view', run(ctx, a) { return db.collection('posts').orderBy('at', 'desc').limit(Number((a && a.limit) || 20)).get().docs.map(d => Object.assign({ id: d.id }, d.data())); } },
    remove: { requires: 'admin', run(ctx, a) { const d = db.doc('posts/' + text(a.id, 40)); if (!d.get().exists) ctx.fail('not_found', 'no such post'); d.delete(); return { removed: a.id }; } },
    now: { requires: 'admin', run(ctx, a) { db.doc('meta/info').update({ now: text(a.text, 240), at: ctx.now }); return { now: text(a.text, 240) }; } },
  },
});
