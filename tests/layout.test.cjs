const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const app=path.join(__dirname,'..','app');
const html=fs.readFileSync(path.join(app,'index.html'),'utf8'),renderer=fs.readFileSync(path.join(app,'renderer.js'),'utf8'),player=fs.readFileSync(path.join(app,'player.js'),'utf8'),css=fs.readFileSync(path.join(app,'style.css'),'utf8');
test('studio no longer renders old preview title, recording title, or sidebar status',()=>{
 const sidebar=html.slice(html.indexOf('<aside>'),html.indexOf('</aside>'));
 assert.doesNotMatch(sidebar,/Offline-first|sidebar-status|Ton Samith|v0\.1\./);
 assert.match(sidebar,/<button class="nav settings-nav"[^>]*><span data-icon="settings"><\/span> Settings<\/button><\/div>$/);
 assert.doesNotMatch(html,/Speech preview|class="audio-info"/);
 assert.doesNotMatch(renderer,/Last recording:/);
 assert.match(html,/<footer class="app-footer" id="appFooter">[\s\S]*?id="footerVersion">v0\.1\.8[\s\S]*?Ton Samith<\/span><\/footer><\/main>/);
});
test('playback and conversion pause are separate; conversion pause is only inside active task',()=>{
 const dock=html.slice(html.indexOf('<div class="transport">'),html.indexOf('<div id="studioTask"'));
 assert.match(dock,/class="premium-player studio-player" data-player="audio"/);
 assert.match(dock,/id="generate"/);assert.match(dock,/id="export"/);
 assert.doesNotMatch(dock,/id="cancel"/);
 const task=html.slice(html.indexOf('<div id="studioTask"'),html.indexOf('<div class="segment-preview"'));
 assert.match(task,/id="cancel"[^>]*hidden>Pause conversion<\/button>/);
 assert.match(renderer,/\$\('cancel'\)\.hidden=!studioActive/);
});
test('full-span timeline is independent of playback controls and uses a glass surface',()=>{
 assert.match(player,/timeline\.append\(wave,seek\)/);
 assert.match(player,/root\.append\(timeline,transport,stamp,controls,foot\)/);
 assert.match(css,/grid-template-areas:"timeline timeline timeline" "transport time controls"/);
 assert.match(css,/backdrop-filter:blur\(16px\)/);
 assert.match(css,/\.premium-player \.player-seek\{[^}]*width:100%/);
});
