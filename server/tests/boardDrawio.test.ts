import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { deflateRawSync } from 'node:zlib';
import { cssColor, drawioImageData, drawioImageName, drawioPages, drawioRich, drawioText, drawioToElements, looksLikeDrawio, nearestColor } from '../../shared/boardDrawio.ts';
import { boundsOf, connectorGeometry, exactTextBox, shapePath } from '../../shared/boardGeometry.ts';
import { lookAfterPatch, richForText, type ConnectorElement, type FrameElement, type ImageElement, type ShapeElement, type TextElement } from '../../shared/boards.ts';
import { sanitizeElement } from '../boards/elements.ts';

const MODEL = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="a" value="Début&lt;br&gt;du &amp;amp; flux" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;" vertex="1" parent="1"><mxGeometry x="40" y="40" width="120" height="60" as="geometry"/></mxCell>
<mxCell id="b" value="Valide ?" style="rhombus;fillColor=#ffe6cc;strokeColor=#d79b00;" vertex="1" parent="1"><mxGeometry x="240" y="30" width="100" height="80" as="geometry"/></mxCell>
<mxCell id="t" value="Titre" style="text;html=1;fontSize=20;align=center;" vertex="1" parent="1"><mxGeometry x="40" y="200" width="160" height="30" as="geometry"/></mxCell>
<mxCell id="sw" value="Équipe" style="swimlane;fillColor=#e1d5e7;" vertex="1" parent="1"><mxGeometry x="600" y="20" width="200" height="200" as="geometry"/></mxCell>
<object label="Dedans" id="in"><mxCell style="ellipse;fillColor=#f8cecc;" vertex="1" parent="sw"><mxGeometry x="40" y="60" width="100" height="60" as="geometry"/></mxCell></object>
<mxCell id="img" value="Logo" style="shape=image;verticalLabelPosition=bottom;aspect=fixed;imageAspect=0;image=data:image/png,iVBORw0KGgo=;" vertex="1" parent="1"><mxGeometry x="0" y="300" width="64" height="48" as="geometry"/></mxCell>
<mxCell id="web" style="shape=image;image=https://exemple.fr/a.png;" vertex="1" parent="1"><mxGeometry x="100" y="300" width="10" height="10" as="geometry"/></mxCell>
<mxCell id="e1" value="oui" style="edgeStyle=orthogonalEdgeStyle;exitX=1;exitY=0.25;entryX=0;entryY=0.5;jumpStyle=arc;flowAnimation=1;strokeWidth=3;" edge="1" parent="1" source="a" target="b"><mxGeometry relative="1" as="geometry"><Array as="points"><mxPoint x="200" y="55"/></Array></mxGeometry></mxCell>
<mxCell id="e2" style="curved=1;endArrow=none;startArrow=classic;dashed=1;strokeColor=#b85450;" edge="1" parent="1" source="b" target="in"><mxGeometry relative="1" as="geometry"/></mxCell>
<mxCell id="e3" edge="1" parent="1" target="b"><mxGeometry relative="1" as="geometry"><mxPoint x="300" y="300" as="sourcePoint"/></mxGeometry></mxCell>
<mxCell id="l3" value="libellé" style="edgeLabel;html=1;" vertex="1" parent="e3"><mxGeometry relative="1" as="geometry"/></mxCell>
<mxCell id="e4" edge="1" parent="1" source="a" target="img"><mxGeometry relative="1" as="geometry"/></mxCell>
</root></mxGraphModel>`;

describe('import draw.io', () => {
  it('reconnaît un diagramme et lit les pages, compressées ou non', async () => {
    assert.ok(looksLikeDrawio(`<?xml version="1.0"?>\n<mxfile><diagram name="P">x</diagram></mxfile>`));
    assert.ok(looksLikeDrawio(encodeURIComponent(MODEL)));
    assert.ok(!looksLikeDrawio('flowchart TD\n A --> B'));
    assert.equal((await drawioPages(MODEL)).length, 1);
    const compressed = deflateRawSync(Buffer.from(encodeURIComponent(MODEL))).toString('base64');
    const pages = await drawioPages(`<mxfile><diagram name="Un">${compressed}</diagram><diagram name="Deux">${MODEL}</diagram></mxfile>`);
    assert.deepEqual(
      pages.map((page) => page.name),
      ['Un', 'Deux'],
    );
    assert.equal(drawioToElements(pages[0]!.model).elements.length, drawioToElements(pages[1]!.model).elements.length);
  });

  it('convertit formes, textes, conteneurs et liens', () => {
    const { elements, images, skipped } = drawioToElements(MODEL);
    assert.equal(skipped, 0);
    // Les images deviennent des éléments `image` à remplir : intégrée au fichier (data:) ou à une adresse web.
    const pictures = elements.filter((element): element is ImageElement => element.type === 'image');
    assert.deepEqual(
      pictures.map((picture) => [picture.name, picture.w, picture.h, picture.asset]),
      [
        ['Logo', 64, 48, ''],
        ['image', 10, 10, ''],
      ],
    );
    assert.deepEqual(
      images.map((image) => [image.elementId, image.source]),
      [
        [pictures[0]!.id, 'data:image/png,iVBORw0KGgo='],
        [pictures[1]!.id, 'https://exemple.fr/a.png'],
      ],
    );
    const shapes = elements.filter((element): element is ShapeElement => element.type === 'shape');
    assert.deepEqual(
      shapes.map((shape) => [shape.shape, shape.text, shape.color]),
      [
        ['rounded', 'Début\ndu & flux', 'blue'],
        ['diamond', 'Valide ?', 'orange'],
        ['ellipse', 'Dedans', 'red'],
      ],
    );
    const inside = shapes[2]!;
    assert.deepEqual([inside.x, inside.y], [640, 80], 'position relative au conteneur');
    const frame = elements.find((element): element is FrameElement => element.type === 'frame')!;
    assert.equal(frame.title, 'Équipe');
    const text = elements.find((element): element is TextElement => element.type === 'text')!;
    assert.deepEqual([text.size, text.align], ['l', 'center']);

    const [first, second, third] = elements.filter((element): element is ConnectorElement => element.type === 'connector');
    assert.equal(first!.from.id, shapes[0]!.id);
    assert.deepEqual([first!.from.side, first!.from.t, first!.to.side, first!.to.t], ['right', 0.25, 'left', undefined]);
    assert.deepEqual([first!.route, first!.label, first!.weight, first!.jump, first!.animation], ['elbow', 'oui', 'l', 'arc', 'flow']);
    assert.deepEqual(first!.waypoints, [{ x: 200, y: 55 }]);
    assert.deepEqual([second!.route, second!.arrowStart, second!.arrowEnd, second!.dashed, second!.color], ['curve', true, false, true, 'red']);
    assert.deepEqual([third!.from.id, third!.from.x, third!.from.y, third!.label], [null, 300, 300, 'libellé']);
    const fourth = elements.filter((element): element is ConnectorElement => element.type === 'connector')[3]!;
    assert.equal(fourth.to.id, pictures[0]!.id, 'un lien s’accroche à une image');
  });

  it('lit les images intégrées à un fichier draw.io', () => {
    // draw.io écrit le base64 sans « ;base64 » ; la forme habituelle est lue aussi.
    const png = drawioImageData('data:image/png,iVBORw0KGgo=')!;
    assert.deepEqual([png.mime, [...png.bytes.slice(0, 4)]], ['image/png', [0x89, 0x50, 0x4e, 0x47]]);
    assert.deepEqual([...drawioImageData('data:image/png;base64,iVBORw0KGgo=')!.bytes.slice(1, 4)], [0x50, 0x4e, 0x47]);
    const svg = drawioImageData('data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E')!;
    assert.equal(new TextDecoder().decode(svg.bytes), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    assert.equal(drawioImageData('https://exemple.fr/a.png'), null);
    assert.equal(drawioImageName('Mon: logo', 'image/svg+xml'), 'Mon logo.svg');
    assert.equal(drawioImageName('', 'image/png'), 'image.png');
  });

  it('lit les libellés HTML et rapproche les couleurs', () => {
    assert.equal(drawioText('<div>Ligne&nbsp;1</div><div>Ligne <b>2</b></div>'), 'Ligne 1\nLigne 2');
    assert.equal(nearestColor('#82b366'), 'green');
    assert.equal(nearestColor('#666666'), 'gray');
    assert.equal(nearestColor('#000000'), 'default');
    assert.equal(nearestColor('none'), null);
  });

  // Diagramme réel (draw.io 22) : groupes imbriqués dans un UserObject, bulles retournées, texte HTML avec du texte
  // caché (taille nulle), lien de longueur nulle, image `data:image/png,…` tournée.
  const REAL = `<mxfile><diagram name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="g0" value="" style="group" parent="1" vertex="1" connectable="0"><mxGeometry x="120" y="15.5" width="4257" height="851" as="geometry"/></mxCell>
<UserObject label="" tags="Avia" id="g1"><mxCell style="group" parent="g0" vertex="1" connectable="0"><mxGeometry y="84.5" width="4257" height="767" as="geometry"/></mxCell></UserObject>
<mxCell id="zero" style="edgeStyle=orthogonalEdgeStyle;exitX=0.5;exitY=1;" parent="g1" edge="1"><mxGeometry relative="1" as="geometry"><mxPoint y="502.74" as="sourcePoint"/><mxPoint y="502.74" as="targetPoint"/></mxGeometry></mxCell>
<mxCell id="frame" value="" style="rounded=0;whiteSpace=wrap;html=1;dashed=1;dashPattern=8 4 1 4;strokeWidth=3;fillColor=none;strokeColor=#D79B00;" parent="g1" vertex="1"><mxGeometry x="72" y="30" width="2950" height="610" as="geometry"/></mxCell>
<mxCell id="a" value="HmiExchanger" style="rounded=0;whiteSpace=wrap;html=1;fillColor=#e1d5e7;strokeColor=#9673a6;" parent="g1" vertex="1"><mxGeometry x="1081" y="367" width="128" height="60" as="geometry"/></mxCell>
<mxCell id="e" value="" style="endArrow=classic;html=1;exitX=1;exitY=0.25;entryX=0;entryY=0.25;" parent="g1" source="a" target="b" edge="1"><mxGeometry relative="1" as="geometry"/></mxCell>
<mxCell id="b" value="NAV_VSR" style="rounded=0;whiteSpace=wrap;html=1;fillColor=#e1d5e7;strokeColor=#9673a6;" parent="g1" vertex="1"><mxGeometry x="1846.51" y="366.34" width="116.98" height="60" as="geometry"/></mxCell>
<mxCell id="g2" value="" style="group" parent="g1" vertex="1" connectable="0"><mxGeometry x="3072" y="241" width="350" height="119" as="geometry"/></mxCell>
<mxCell id="bubble" value="&lt;div&gt;&lt;b&gt;&lt;i&gt;&lt;font style=&quot;color: rgb(0, 0, 0);&quot;&gt;DMS_TO_UAV.xml&lt;/font&gt;&lt;/i&gt;&lt;/b&gt;&lt;/div&gt;&lt;div&gt;&lt;br&gt;&lt;/div&gt;&lt;div style=&quot;text-align: left;&quot;&gt;&lt;span style=&quot;font-size: 0px;&quot;&gt;cach%C3%A9%3CmxGraphModel%3E&lt;/span&gt;&lt;span style=&quot;font-size: 11px;&quot;&gt;&lt;font face=&quot;Arial, sans-serif&quot;&gt;SpotWindDir&lt;/font&gt;&lt;/span&gt;&lt;span style=&quot;font-size: 11px; color: rgba(0, 0, 0, 0);&quot;&gt;invisible&lt;/span&gt;&lt;span style=&quot;font-size: 11px;&quot;&gt; = 95.0&lt;/span&gt;&lt;/div&gt;" style="shape=callout;whiteSpace=wrap;html=1;perimeter=calloutPerimeter;align=center;verticalAlign=top;size=52;position=0.46;base=60;position2=0.71;flipV=1;flipH=1;strokeColor=#9673A6;strokeWidth=2;" parent="g2" vertex="1"><mxGeometry y="2" width="340" height="119" as="geometry"/></mxCell>
<mxCell id="code" value="&lt;div&gt;&amp;nbsp;{&lt;/div&gt;&lt;div&gt;&lt;span style=&quot;white-space: pre;&quot;&gt;&#x9;&lt;/span&gt;&quot;cmdId&quot;:   1&lt;/div&gt;" style="text;html=1;align=center;verticalAlign=middle;whiteSpace=wrap;" parent="g2" vertex="1"><mxGeometry x="-13" y="32.26" width="280" height="153.74" as="geometry"/></mxCell>
<mxCell id="dot" value="&lt;b&gt;&lt;font style=&quot;color: rgb(255, 255, 255);&quot;&gt;1&lt;/font&gt;&lt;/b&gt;" style="ellipse;whiteSpace=wrap;html=1;aspect=fixed;fillColor=#FF0000;strokeColor=none;" parent="g2" vertex="1"><mxGeometry x="141" y="73.83" width="20" height="20" as="geometry"/></mxCell>
<mxCell id="img" value="" style="shape=image;aspect=fixed;imageAspect=0;image=data:image/png,iVBORw0KGgo=;rotation=-165;" parent="g1" vertex="1"><mxGeometry x="308.65" y="469" width="40.01" height="44" as="geometry"/></mxCell>
<mxCell id="pill" value="Mission" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#e1d5e7;strokeColor=#9673a6;flipV=1;" parent="g1" vertex="1"><mxGeometry x="3876" y="30" width="120" height="30" as="geometry"/></mxCell>
</root></mxGraphModel></diagram></mxfile>`;

  it('importe un diagramme réel : groupes imbriqués, bulles, texte caché, lien vide', async () => {
    const [page] = await drawioPages(REAL);
    const { elements, images, skipped } = drawioToElements(page!.model, { zStart: 10 });
    assert.equal(skipped, 1, 'le lien de longueur nulle est écarté');
    // L'ordre du fichier fait l'empilement : le lien est entre ses deux formes.
    assert.deepEqual(
      elements.map((element) => [element.type, element.z]),
      [['shape', 10], ['shape', 11], ['connector', 12], ['shape', 13], ['shape', 14], ['text', 15], ['shape', 16], ['image', 17], ['shape', 18]],
    );
    // Le tableau tient dans ses bornes (plus d'erreur au calcul des liens).
    assert.ok(boundsOf(elements, new Map(elements.map((element) => [element.id, element]))));

    const frame = elements[0] as ShapeElement;
    assert.deepEqual([frame.x, frame.y, frame.w, frame.h], [192, 130, 2950, 610], 'positions cumulées des groupes, au centième');
    assert.deepEqual([frame.look?.fill, frame.look?.stroke, frame.look?.width, frame.look?.dash], ['none', '#d79b00', 3, '24 12 3 12']);

    const exchanger = elements[1] as ShapeElement;
    assert.deepEqual([exchanger.look?.fill, exchanger.look?.stroke, exchanger.look?.text, exchanger.look?.width, exchanger.look?.fontSize], ['#e1d5e7', '#9673a6', 'default', 1, 12]);
    const link = elements[2] as ConnectorElement;
    assert.deepEqual([link.from.side, link.from.t, link.to.side, link.to.t, link.look?.width, link.look?.stroke], ['right', 0.25, 'left', 0.25, 1, 'default']);

    const bubble = elements[4] as ShapeElement;
    assert.equal(bubble.shape, 'callout');
    assert.deepEqual(bubble.look?.callout, [52, 0.46, 0.71, 60]);
    assert.deepEqual([bubble.look?.flipH, bubble.look?.flipV, bubble.look?.valign], [true, true, 'top']);
    assert.equal(bubble.text, 'DMS_TO_UAV.xml\n\nSpotWindDir = 95.0', 'le texte caché (taille nulle, transparent) disparaît');
    assert.deepEqual(bubble.look?.rich, [
      { r: [{ t: 'DMS_TO_UAV.xml', b: true, i: true }] },
      { r: [] },
      { a: 'left', r: [{ t: 'SpotWindDir', z: 11, f: 'Arial, sans-serif' }, { t: ' = 95.0', z: 11 }] },
    ]);
    // Retournée verticalement : la pointe (52 px) passe en haut, le texte commence en dessous.
    assert.deepEqual(exactTextBox('callout', 340, 119, bubble.look!), { x: 2, y: 54, w: 336, h: 63 });

    const code = elements[5] as TextElement;
    assert.deepEqual(code.look?.rich?.map((line) => line.r.map((run) => run.t).join('')), [' {', '\t"cmdId": 1'], 'espaces insécables et tabulation gardés, espaces regroupés');

    const dot = elements[6] as ShapeElement;
    assert.deepEqual([dot.shape, dot.look?.fill, dot.look?.stroke, dot.look?.rich], ['ellipse', '#ff0000', 'none', [{ r: [{ t: '1', b: true, c: '#ffffff' }] }]]);
    const picture = elements[7] as ImageElement;
    assert.deepEqual(picture.look, { rotate: -165, stretch: true });
    assert.equal(images[0]!.elementId, picture.id);
    const pill = elements[8] as ShapeElement;
    assert.deepEqual([pill.shape, pill.look?.radius, pill.look?.flipV], ['rounded', 4.5, true]);
  });

  it('dessine les bulles et ne casse pas sur un lien réduit à un point', () => {
    assert.equal(shapePath('callout', 100, 60, { callout: [20, 0.2, 0.1, 30] }), 'M0,0 H100 V40 H50 L10,60 L20,40 H0 Z');
    const point = { id: null, side: null, x: 5, y: 5 };
    const geometry = connectorGeometry({ id: 'c', type: 'connector', z: 1, from: point, to: point, label: '', route: 'elbow', dashed: false, arrowStart: false, arrowEnd: true, color: 'default' }, new Map());
    assert.equal(geometry.points.length, 2);
  });

  it('lit les couleurs et le texte HTML de draw.io', () => {
    assert.equal(cssColor('rgb(215, 155, 0)'), '#d79b00');
    assert.equal(cssColor('#000'), null, 'le noir est l’encre du thème');
    assert.equal(cssColor('light-dark(rgb(0, 0, 0), rgb(255, 255, 255))'), null);
    assert.equal(cssColor('rgba(0, 0, 0, 0)'), 'hidden');
    const base = { size: 12, color: null, font: null, bold: false, italic: false, underline: false, align: 'center' as const };
    assert.deepEqual(drawioRich('<span>A</span><br><div><br></div><div>B</div>', base, true), [{ r: [{ t: 'A' }] }, { r: [] }, { r: [{ t: 'B' }] }]);
    assert.deepEqual(drawioRich('Ligne 1\nLigne 2', base, false), [{ r: [{ t: 'Ligne 1' }] }, { r: [{ t: 'Ligne 2' }] }]);
    assert.deepEqual(drawioRich('<a href="javascript:alert(1)">x</a><a href="https://exemple.fr">y</a>', base, true), [{ r: [{ t: 'x' }, { t: 'y', href: 'https://exemple.fr' }] }]);
  });

  it('nettoie l’apparence exacte côté serveur, et la retire quand on change la couleur ou le texte', () => {
    const clean = sanitizeElement({
      id: 'x',
      type: 'shape',
      z: 1,
      x: 0,
      y: 0,
      w: 100,
      h: 50,
      shape: 'callout',
      text: 'a',
      color: 'default',
      fill: 'solid',
      size: 'm',
      look: { fill: '#E1D5E7', stroke: 'red;background:url(x)', text: 'default', width: 2, dash: '3 3; x', rotate: 90, font: 'Arial</style>', callout: [30, 0.5, 0.5, 20], rich: [{ a: 'left', r: [{ t: 'a', b: true, c: 'url(x)', href: 'javascript:1' }] }], evil: 1 },
    }) as ShapeElement;
    assert.deepEqual(clean.look, { fill: '#e1d5e7', text: 'default', width: 2, rotate: 90, callout: [30, 0.5, 0.5, 20], rich: [{ a: 'left', r: [{ t: 'a', b: true }] }] });
    assert.equal((sanitizeElement({ id: 'y', type: 'connector', z: 1, from: {}, to: {}, look: { stroke: '#ff0000', width: 1, dash: '6 3' } }) as ConnectorElement).look?.dash, '6 3');

    const look = { fill: '#e1d5e7', stroke: '#9673a6', text: 'default', fontSize: 12, rich: [{ r: [{ t: 'a', c: '#ff0000', z: 11 }] }] };
    assert.deepEqual(lookAfterPatch(look, { color: 'blue' }), { fontSize: 12, rich: [{ r: [{ t: 'a', z: 11 }] }] });
    assert.deepEqual(lookAfterPatch(look, { text: 'b' }), { fill: '#e1d5e7', stroke: '#9673a6', text: 'default', fontSize: 12 });
    assert.equal(lookAfterPatch({ width: 2 }, { weight: 'l' }), undefined);
    assert.deepEqual(lookAfterPatch(look, { x: 4 }), look, 'déplacer ne change rien');
  });

  it('garde la mise en forme d’un texte importé réécrit sur le tableau', () => {
    const bubble = [{ r: [{ t: '1', b: true as const, c: '#ffffff' }] }];
    assert.deepEqual(richForText(bubble, '0a'), [{ r: [{ t: '0a', b: true, c: '#ffffff' }] }], 'le gras et la couleur restent');
    assert.deepEqual(richForText(bubble, '1'), bubble, 'texte inchangé : morceaux inchangés');

    const mixed = [
      { a: 'left' as const, r: [{ t: 'Titre ', b: true as const, z: 14 }, { t: 'lien', b: true as const, z: 14, href: 'https://exemple.fr', u: true as const }] },
      { r: [] },
      { r: [{ t: 'Détail', i: true as const }] },
    ];
    const next = richForText(mixed, 'Titre lien\nAjout\nAutre\nEncore');
    assert.deepEqual(next?.[0], mixed[0], 'une ligne inchangée garde ses morceaux et son lien');
    assert.deepEqual(next?.[1], { r: [{ t: 'Ajout', b: true, z: 14 }] }, 'ligne vide d’avant : mise en forme de la ligne écrite au-dessus');
    assert.deepEqual(next?.[2], { r: [{ t: 'Autre', i: true }] }, 'ligne réécrite : sa mise en forme, sans le lien');
    assert.deepEqual(next?.[3], { r: [{ t: 'Encore', i: true }] }, 'ligne ajoutée : celle de la dernière ligne');
    assert.deepEqual(richForText(mixed, 'Titre\n\nx')?.slice(0, 2), [{ a: 'left', r: [{ t: 'Titre', b: true, z: 14 }] }, { r: [] }]);

    assert.equal(richForText([{ r: [{ t: 'a' }] }], 'b'), undefined, 'sans mise en forme, plus rien à garder');
    assert.equal(richForText([], 'b'), undefined);
  });
});
