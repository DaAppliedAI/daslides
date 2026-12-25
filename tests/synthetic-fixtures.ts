import {compileHtml, transaction, type PageDoc, type TextNode} from '@da-editor/page-engine';
import {plainText,rt} from '@da-editor/rich-text';
export const page = () => compileHtml('<article data-mode="report"><section data-page=""><h1>Public garden</h1><p>Plants need water.</p><h2>Flowers attract bees.</h2></section></article>', {documentId:'synthetic-garden',idPrefix:'demo'}).doc;
export const pick=(d:PageDoc)=>Object.values(d.nodes).find((n):n is TextNode=>n.type==='text' && plainText(n.content).includes('Plants'))!;
export const edit=(d:PageDoc)=>transaction(d,[{op:'setText',id:pick(d).id,content:rt.doc(rt.p(rt.text('Plants need light and water.')))}],{expect:{[pick(d).id]:d.revs[pick(d).id]??0},actor:{kind:'agent',taskId:'demo',runId:'local'}});
