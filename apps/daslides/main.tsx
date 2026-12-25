import {openEditor} from '../start';
import {localHost} from '../host';
import {PageEditor} from '@da-editor/slides';
import {compileHtml, pageEngine} from '@da-editor/page-engine';
import '@da-editor/slides/styles.css';

openEditor(async () => {
  const {doc} = compileHtml(
    '<section data-page style="background:#193d33;color:#fff7e3;padding:90px"><h1 style="font-size:94px;color:#fff7e3;font-family:Georgia">The garden in bloom</h1><p style="font-size:34px;color:#e9cf93">A spring field guide  ·  East Gate Garden</p></section>' +
    '<section data-page style="padding:90px;background:#fbf2df"><h1 style="font-size:76px;color:#193d33">Where to plant</h1><p>Choose a sunny spot near a water source.</p></section>',
    {documentId:'garden-slides', idPrefix:'garden', title:'Garden talk', mode:'slides', size:{width:1280,height:720}}
  );
  const host = localHost(pageEngine, doc, localStorage);
  return <PageEditor host={host} doc={await host.load()} />;
});
