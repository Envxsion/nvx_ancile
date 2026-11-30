/**
 * ------------------------------------------------------------------
 *  Title    |  Settings rows: Code intelligence
 *  Ref      |  CD1a · settings-registry.ts · apps/cockpit
 *           |  codeintel/CodeServers.tsx
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The one row for the language servers' card, written
 *           |  here because settings-registry.ts is at its line limit
 *           |  (the ratchet in test/ratchets). It is appended to the
 *           |  registry after the rows that came before it, and sits
 *           |  in Extensions and automations, under Automations.
 *  How      |  A Spec like any other row; the registry's own row()
 *           |  turns it into an entry. The type is imported only for
 *           |  its shape, so there is no import cycle at run time.
 * ------------------------------------------------------------------
 */

import type { Spec } from './settings-registry';

export const CODE_SERVER_SPECS: readonly Spec[] = [
  {
    id: 'extensions.codeServers',
    section: 'Automations',
    level: 'more',
    label: 'Code intelligence',
    line: 'Language servers and ast-grep, so agents can find and change code without reading whole files.',
    help: 'TypeScript, Python, Rust and Go servers, and ast-grep to search and rewrite by code shape. Fetched only when you turn one on and checked against a pinned hash; one already installed is used as it is.',
    risk: 'safety',
    control: { kind: 'panel', id: 'codeServers' },
    phrases: [
      'language server',
      'lsp',
      'code intelligence',
      'go to definition',
      'find references',
      'typescript server',
      'pyright',
      'rust analyzer',
      'gopls',
      'errors after an edit',
      'ast-grep',
      'search by structure',
      'rewrite code',
      'structural search',
    ],
    related: ['extensions.codingLab', 'extensions.mcpServers'],
  },
];
