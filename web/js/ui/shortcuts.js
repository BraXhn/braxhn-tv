// Listan med kortkommandon (? eller menyn Kortkommandon). Laddas när den öppnas (router.js), inte vid start.
import { esc, t } from '../core.js';
import { openDialog } from './dialog.js';

const SHORTCUTS = [[t('Överallt'), [['?', t('Visa den här listan')], ['/', t('Sök')], ['Tab', t('Första tabbstoppet: Hoppa till innehållet')], ['← → ↑ ↓', t('Flytta fokus till det närmaste i pilens riktning (kort, knappar, menyer)')],
    ['Enter', t('Öppna det markerade kortet')], [t('Shift+F10 eller Menu'), t('Kortets meny (spela, Min lista, sedd …)')], ['Esc', t('Stäng dialog, meny eller panel')], [t('Bakåt eller Esc'), t('Med fjärrkontroll: förra sidan när inget är öppet')]]],
  [t('Spelaren'), [[t('Mellanslag eller k'), t('Spela/pausa')], [t('← eller j'), t('10 sekunder bakåt')], [t('→ eller l'), t('10 sekunder framåt')], ['↑ ↓', t('Volym')],
    ['m', t('Ljud av/på')], ['c', t('Undertexter av/på')], ['< >', t('Långsammare/snabbare')], ['f', t('Helskärm')], ['0–9', t('Hoppa till 0 %, 10 % … 90 %')],
    ['Home End', t('Början/slutet (på tidslinjen)')], ['PageUp PageDown', t('En minut framåt/bakåt (på tidslinjen)')],
    ['s', t('Hoppa över intro/eftertexter (när knappen visas)')], ['Esc', t('Litet fönster')], [t('Mediaknapparna'), t('Spela/pausa, spola, nästa/föregående')]]],
  [t('Språkinlärning (kugghjulet i spelaren)'), [['a d', t('Föregående/nästa replik')], ['r', t('Upprepa repliken')], ['x', t('Upprepa repliken långsamt')],
    ['p', t('Pausa efter varje replik av/på')], ['w', t('Välj ord i repliken (← → mellan orden, Enter sparar)')]]],
  [t('TV-guiden och foton'), [['← → ↑ ↓', t('Flytta mellan program/kanaler och foton')], ['PageUp PageDown', t('En skärm i taget')], ['Enter', t('Öppna programmet eller fotot')], ['Esc', t('Stäng fotovisaren')]]],
  [t('Läsaren'), [[t('→ eller Mellanslag'), t('Nästa sida (manga: ←)')], ['← PageUp', t('Föregående sida')], ['Home End', t('Första/sista sidan')], ['t', t('Innehåll')],
    ['b', t('Bokmärk sidan')], ['+ −', t('Zooma serietidningen')], ['f', t('Helskärm')], ['Esc', t('Tillbaka till boken')]]]];
/** Visar dialogen med alla kortkommandon */
export function showShortcuts() {
  openDialog({ title: t('Kortkommandon'), body: SHORTCUTS.map(([h, list]) => `<h3>${esc(h)}</h3><table class="tbl keys">${list.map(([k, tm]) =>
    `<tr><td>${k.split(' ').map(x => [t('eller'), '…'].includes(x) ? esc(x) : `<kbd>${esc(x)}</kbd>`).join(' ')}</td><td>${esc(tm)}</td></tr>`).join('')}</table>`).join('') });
}
