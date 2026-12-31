/**
 * What the panel of another application (ChatGPT, Hermes) needs to have a
 * vault's description proposed by that application's own AI: the names of some
 * of its pages and the beginning of its home page (describe-request.mjs).
 *
 * This text leaves for a model, so it has an authorization of its own, one
 * vault at a time (panel-projects.mjs, `excerpt`), and it needs `actions` for
 * that application as well: a description it could not save is not proposed.
 * It is read on a press alone, once, under one deadline, and is not kept.
 */
import { getFileContentStrict, noteDatesStrict } from '../rest-client.mjs';
import { HOME_PAGES, describeRequest, isTelling } from './describe-request.mjs';
import { panelActionsSource, panelExcerptSource, readAllowed } from './panel-projects.mjs';
import { endpointOf } from './vault-connection.mjs';

export const EXCERPT_FORMAT = 1;

/** For the two requests together: under the 12 seconds the Hermes plugin gives one question. */
export const EXCERPT_MS = 8000;

const SAID = { unusable: 'silent', unreachable: 'silent', found: 'found', empty: 'empty', failed: 'failed' };

/**
 * @param {{ project: string, configPath: string, application: string|null, vault: string|null, language?: string, deadlineAt?: number }} server `vault` null: the project's primary
 * @returns {Promise<{ format: number, excerpt: { status: 'found', vault: string, instructions: string, input: string } | { status: 'not-allowed'|'silent'|'empty'|'failed' } }>}
 */
export async function readPanelExcerpt({ findLocal, application, vault = null, language = 'en', deadlineAt: end = Infinity, ...server }) {
  const find = (cfg, here) => {
    const { target: may } = panelActionsSource(cfg, server.project, application, here);
    if (!may) return { status: 'not-allowed' };
    const { target, ...why } = panelExcerptSource(cfg, server.project, { ...here, vault });
    // Either one withdrawn and given again counts as another authorization.
    return target ? { target: { ...target, readId: `${may.allowedId}.${target.readId}` } } : why;
  };
  const said = await readAllowed(server, find, async (cfg, target, holds) => {
    const deadlineAt = Math.min(Date.now() + EXCERPT_MS, end);
    const left = () => Math.max(1, deadlineAt - Date.now());
    const { endpoint, status } = await endpointOf(cfg, target, { timeoutMs: left(), findLocal });
    if (!endpoint) return { status };
    const place = { name: target.vault, ...endpoint, get timeoutMs() { return left(); } };
    try {
      if (!holds()) return { status: 'not-allowed' };
      const notes = await noteDatesStrict(place, { deadlineAt });
      const paths = notes.sort((a, b) => b.mtime - a.mtime || (a.path < b.path ? -1 : 1)).map((n) => n.path);
      let home = null;
      for (const page of HOME_PAGES.filter((one) => paths.includes(one))) {
        if (!holds()) return { status: 'not-allowed' };
        // Empty or not readable, the next one is tried; without any, the names still say something.
        const got = await getFileContentStrict(place, page, { deadlineAt }).catch(() => null);
        if (Date.now() > deadlineAt) return { status: 'unreachable' };
        if (got && got.status === 200 && got.finalUrlMatches && !got.redirected && got.contentRange === null && isTelling(got.content)) {
          home = got.content;
          break;
        }
      }
      if (Date.now() > deadlineAt) return { status: 'unreachable' };
      const request = describeRequest({ vault: target.vault, paths, home, language });
      return request ? { status: 'found', vault: target.vault, ...request } : { status: 'empty' };
    } catch (err) {
      return { status: err?.kind === 'unreachable' || err?.kind === 'timeout' ? 'unreachable' : 'failed' };
    }
  }, 'not-allowed');
  return { format: EXCERPT_FORMAT, excerpt: said.status === 'found' ? said : { status: SAID[said.status] ?? 'not-allowed' } };
}
