import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BoardElement, ConnectorElement, MindElement, ShapeElement } from '../../shared/boards.ts';
import { d2String, exportD2 } from '../../shared/boardD2.ts';

const shape = (id: string, text: string, x: number, y: number, extra: Partial<ShapeElement> = {}): ShapeElement => ({
  id,
  type: 'shape',
  z: 1,
  x,
  y,
  w: 120,
  h: 56,
  shape: 'rect',
  text,
  color: 'default',
  fill: 'solid',
  size: 'm',
  ...extra,
});

const link = (id: string, from: string | null, to: string | null, extra: Partial<ConnectorElement> = {}): ConnectorElement => ({
  id,
  type: 'connector',
  z: 5,
  from: { id: from, side: null, x: 0, y: 0 },
  to: { id: to, side: null, x: 0, y: 0 },
  label: '',
  route: 'elbow',
  dashed: false,
  arrowStart: false,
  arrowEnd: true,
  color: 'default',
  ...extra,
});

const mind = (id: string, text: string, parent: string | null, x: number, y: number): MindElement => ({
  id,
  type: 'mind',
  z: 1,
  x,
  y,
  w: 120,
  h: 40,
  text,
  color: 'default',
  parent,
  direction: 'right',
});

/** Relit une chaîne D2 entre guillemets (échappements `\\`, `\"`, `\n`, `\$`). */
function readString(source: string, start: number): { text: string; end: number } {
  assert.equal(source[start], '"');
  let text = '';
  for (let index = start + 1; index < source.length; index += 1) {
    const char = source[index]!;
    if (char === '"') return { text, end: index + 1 };
    if (char === '\\') {
      const next = source[(index += 1)]!;
      text += next === 'n' ? '\n' : next;
    } else {
      assert.notEqual(char, '\n', 'pas de retour à la ligne brut dans une chaîne');
      text += char;
    }
  }
  throw new Error('chaîne non fermée');
}

/**
 * Lecture minimale du D2 produit : nœuds (chemin → libellé), liens (`a.b -> c` et libellé), réglages, et contrôle que
 * les blocs se ferment et que les liens visent des nœuds déclarés.
 */
function readD2(source: string): { direction: string; nodes: Map<string, string>; edges: string[]; attributes: Map<string, string[]> } {
  const nodes = new Map<string, string>();
  const attributes = new Map<string, string[]>();
  const edges: string[] = [];
  const stack: string[] = [];
  let direction = '';
  let owner: string | null = null;
  const settings = (target: string, body: string): void => {
    for (const part of body.split(';').map((entry) => entry.trim()).filter(Boolean)) {
      assert.match(part, /^(shape|style\.[a-z-]+): ("#[0-9a-f]+"|[a-z]+|\d+|true)$/, `réglage ${part}`);
      attributes.set(target, [...(attributes.get(target) ?? []), part.replace(/"/g, '')]);
    }
  };
  for (const raw of source.split('\n')) {
    const line = raw.trim();
    const indent = raw.length - raw.trimStart().length;
    if (line === '}') {
      assert.ok(owner !== null || stack.length, 'accolade fermante en trop');
      if (owner !== null) owner = null;
      else stack.pop();
      continue;
    }
    if (owner !== null) {
      settings(owner, line);
      continue;
    }
    assert.equal(indent, stack.length * 2, `indentation de « ${line} »`);
    if (line.startsWith('direction: ')) {
      direction = line.slice(11);
      continue;
    }
    // Réglages d'une section, avant ses nœuds.
    if (stack.length && /^(shape|style\.[a-z-]+): /.test(line)) {
      settings(stack.join('.'), line);
      continue;
    }
    const edge = /^([\w.]+) (<->|->|<-|--) ([\w.]+)(.*)$/.exec(line);
    const head = edge ? `${edge[1]} ${edge[2]} ${edge[3]}` : /^\w+/.exec(line)![0];
    let rest = edge ? edge[4]! : line.slice(head.length);
    let label = '';
    if (rest.startsWith(': "')) {
      const read = readString(rest, 2);
      label = read.text;
      rest = rest.slice(read.end);
    } else if (rest.startsWith(':')) rest = rest.slice(1);
    rest = rest.trim();
    const path = edge ? head : [...stack, head].join('.');
    if (edge) {
      for (const end of [edge[1]!, edge[3]!]) assert.ok(nodes.has(end), `lien vers ${end}, non déclaré`);
      edges.push(`${head}${label ? ` [${label}]` : ''}`);
    } else nodes.set(path, label);
    if (!rest) continue;
    const inline = /^\{ (.+) \}$/.exec(rest);
    if (inline) settings(path, inline[1]!);
    else {
      assert.equal(rest, '{');
      // Un bloc ouvert : une section a ses réglages puis ses nœuds, un nœud ou un lien ses seuls réglages.
      if (!edge && /^g\d+$/.test(head)) stack.push(head);
      else owner = path;
    }
  }
  assert.equal(stack.length, 0, 'bloc non fermé');
  assert.equal(owner, null, 'bloc non fermé');
  return { direction, nodes, edges, attributes };
}

describe('Export D2', () => {
  const elements: BoardElement[] = [
    shape('s1', 'Début', 0, 0, { shape: 'ellipse' }),
    shape('s2', 'Choix "rapide"', 0, 140, { shape: 'diamond', color: 'blue' }),
    { id: 'p1', type: 'sticky', z: 1, x: 200, y: 140, w: 120, h: 56, text: 'Note\nlongue', color: 'yellow', votes: [] },
    { id: 't1', type: 'text', z: 1, x: 400, y: 140, w: 120, h: 56, text: 'Texte', color: 'red', size: 'm', align: 'left' },
    { id: 'f1', type: 'fast', z: 1, x: 0, y: 300, w: 120, h: 56, ref: { kind: 'ticket', id: 12 }, label: 'Ticket FB-12' },
    mind('m1', 'Idée', null, 200, 300),
    mind('m2', 'Branche', 'm1', 400, 300),
    { id: 'fr', type: 'frame', z: 0, x: -20, y: 100, w: 600, h: 140, title: 'Section', color: 'green' },
    { id: 'pa', type: 'path', z: 1, x: 0, y: 0, w: 10, h: 10, points: [0, 0, 10, 10], color: 'default', width: 3, highlighter: false },
    link('c1', 's1', 's2', { label: 'go | now' }),
    link('c2', 's2', 'p1', { dashed: true, arrowStart: true, color: 'red' }),
    link('c3', 'p1', 't1', { arrowStart: true, arrowEnd: false }),
    link('c4', 's1', 'f1', { arrowEnd: false }),
    link('c5', 's1', null),
    link('c6', 's1', 'pa'),
  ];

  it('écrit nœuds, sections en conteneurs, liens et couleurs', () => {
    const output = exportD2(elements);
    assert.equal(
      output,
      [
        'direction: right',
        'n1: "Début" { shape: oval }',
        'g1: "Section" {',
        '  style.fill: "#dcfce7"',
        '  style.stroke: "#22c55e"',
        '  n2: "Choix \\"rapide\\"" {',
        '    shape: diamond',
        '    style.fill: "#dbeafe"',
        '    style.stroke: "#3b82f6"',
        '  }',
        '  n3: "Note\\nlongue" {',
        '    style.fill: "#fef08a"',
        '    style.stroke: "#eab308"',
        '    style.shadow: true',
        '  }',
        '  n4: "Texte" {',
        '    shape: text',
        '    style.font-color: "#7f1d1d"',
        '  }',
        '}',
        'n5: "Ticket FB-12"',
        'n6: "Idée" { style.border-radius: 8 }',
        'n7: "Branche"',
        'n1 -> g1.n2: "go | now"',
        'n1 -- n5',
        'g1.n2 <-> g1.n3: {',
        '  style.stroke-dash: 3',
        '  style.stroke: "#ef4444"',
        '}',
        'g1.n3 <- g1.n4',
        'n6 -- n7',
      ].join('\n'),
    );
    const read = readD2(output);
    assert.equal(read.direction, 'right');
    assert.deepEqual(
      [...read.nodes],
      [
        ['n1', 'Début'],
        ['g1', 'Section'],
        ['g1.n2', 'Choix "rapide"'],
        ['g1.n3', 'Note\nlongue'],
        ['g1.n4', 'Texte'],
        ['n5', 'Ticket FB-12'],
        ['n6', 'Idée'],
        ['n7', 'Branche'],
      ],
    );
    assert.deepEqual(read.edges, ['n1 -> g1.n2 [go | now]', 'n1 -- n5', 'g1.n2 <-> g1.n3', 'g1.n3 <- g1.n4', 'n6 -- n7']);
  });

  it('se limite aux éléments choisis', () => {
    assert.equal(
      exportD2(elements, new Set(['s1', 's2', 'c1', 'c4'])),
      'direction: down\nn1: "Début" { shape: oval }\nn2: "Choix \\"rapide\\"" {\n  shape: diamond\n  style.fill: "#dbeafe"\n  style.stroke: "#3b82f6"\n}\nn1 -> n2: "go | now"',
    );
    assert.equal(exportD2(elements, new Set(['fr', 'pa', 'c1'])), '');
    assert.equal(exportD2([]), '');
  });

  it('écrit chaque forme, les sections imbriquées et les liens vers une section', () => {
    const kinds = ['rect', 'rounded', 'ellipse', 'diamond', 'parallelogram', 'hexagon', 'cylinder', 'triangle', 'callout'] as const;
    const output = exportD2([
      ...kinds.map((kind, index) => shape(`k${index}`, `Forme ${kind}`, index * 200, 0, { shape: kind })),
      shape('none', 'Sans fond', 0, 400, { fill: 'none', color: 'purple' }),
      shape('out', 'Contour', 200, 400, { fill: 'outline', color: 'orange' }),
      { id: 'outer', type: 'frame', z: 0, x: -50, y: -100, w: 1000, h: 300, title: 'Dehors', color: 'default' },
      { id: 'inner', type: 'frame', z: 0, x: -20, y: -50, w: 400, h: 150, title: '', color: 'default' },
      link('l1', 'inner', 'k7', { label: 'deux\nlignes' }),
      link('l2', 'k0', 'k1', { arrowEnd: false, arrowStart: false }),
    ]);
    const read = readD2(output);
    assert.deepEqual([...read.nodes.keys()], ['g1', 'g1.g2', 'g1.g2.n1', 'g1.g2.n2', 'g1.n3', 'g1.n4', 'g1.n5', 'n6', 'n7', 'n8', 'n9', 'n10', 'n11']);
    assert.equal(read.nodes.get('g1.g2'), ' ', 'une section sans titre garde un libellé vide');
    assert.deepEqual(read.edges, ['g1.g2.n1 -- g1.g2.n2', 'g1.g2 -> n8 [deux\nlignes]']);
    const shapeOf = (path: string): string | undefined =>
      read.attributes
        .get(path)
        ?.find((entry) => entry.startsWith('shape: '))
        ?.slice(7);
    assert.deepEqual(
      ['g1.g2.n1', 'g1.g2.n2', 'g1.n3', 'g1.n4', 'g1.n5', 'n6', 'n7', 'n8', 'n9'].map(shapeOf),
      [undefined, undefined, 'oval', 'diamond', 'parallelogram', 'hexagon', 'cylinder', undefined, 'callout'],
    );
    assert.deepEqual(read.attributes.get('g1.g2.n2'), ['style.border-radius: 8']);
    assert.deepEqual(read.attributes.get('n10'), ['shape: text', 'style.font-color: #581c87']);
    assert.deepEqual(read.attributes.get('n11'), ['style.fill: #ffffff', 'style.stroke: #f97316']);
  });

  it('échappe les guillemets, barres obliques, variables et retours à la ligne', () => {
    assert.equal(d2String('a "b" \\ c ${x} $y # d\r\ne\tf'), '"a \\"b\\" \\\\ c \\${x} $y # d\\ne f"');
    assert.equal(d2String(''), '" "');
    const tricky = 'Prix : ${prix} "TTC" \\ # pas un commentaire\n{ shape: x }';
    const output = exportD2([shape('a', tricky, 0, 0), shape('b', '}', 300, 0), link('l', 'a', 'b', { label: 'x -> y: "z"' })]);
    const read = readD2(output);
    assert.deepEqual([...read.nodes.values()], [tricky, '}']);
    assert.deepEqual(read.edges, ['n1 -> n2 [x -> y: "z"]']);
  });

  it('reprend les couleurs exactes d’un diagramme importé', () => {
    const output = exportD2([
      shape('a', 'A', 0, 0, { look: { fill: '#112233', stroke: 'none', text: '#abcdef', dash: '4 2' } }),
      shape('b', 'B', 300, 0),
      link('l', 'a', 'b', { look: { stroke: '#445566', dash: '2 2' } }),
    ]);
    const read = readD2(output);
    assert.deepEqual(read.attributes.get('n1'), ['style.fill: #112233', 'style.stroke: transparent', 'style.font-color: #abcdef', 'style.stroke-dash: 3']);
    assert.equal(read.attributes.get('n2'), undefined);
    assert.deepEqual(read.attributes.get('n1 -> n2'), ['style.stroke-dash: 3', 'style.stroke: #445566']);
  });

  it('écrit une carte mentale en arbre aux branches sans flèche, vers la droite', () => {
    const output = exportD2([mind('r', 'Projet', null, 0, 100), mind('a', 'Objectifs', 'r', 250, 0), mind('b', 'Équipe', 'r', 250, 200), mind('c', 'Délais', 'a', 500, 0)]);
    assert.equal(output, 'direction: right\nn1: "Objectifs"\nn2: "Délais"\nn3: "Projet" { style.border-radius: 8 }\nn4: "Équipe"\nn1 -- n2\nn3 -- n1\nn3 -- n4');
  });
});
