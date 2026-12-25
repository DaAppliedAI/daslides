import {describe,it} from 'vitest';
import {engineConformance} from '@da-editor/contract/conformance';
import {pageEngine,transaction,type TextNode} from '@da-editor/page-engine';
import {plainText,rt} from '@da-editor/rich-text';
import {page,pick,edit} from './synthetic-fixtures';
describe('page: ten contract cases',()=>{
 const cases=engineConformance(pageEngine,{doc:page(),edit,unrelatedEdit:d=>{const n=Object.values(d.nodes).find((n):n is TextNode=>n.type==='text'&&plainText(n.content).includes('Flowers'))!;return transaction(d,[{op:'setText',id:n.id,content:rt.doc(rt.p(rt.text('Flowers bloom.')))}]);},anchor:d=>({documentId:d.id,revision:d.revision,target:{kind:'text',nodeId:pick(d).id,start:0,end:6,quote:'Plants'}}),anchoredEdit:d=>transaction(d,[{op:'replaceText',id:pick(d).id,start:0,end:6,quote:'Plants',text:'Trees'}]),invalid:d=>transaction(d,[{op:'move',id:d.pages[0]!,parent:pick(d).id,index:0}]),sameContent:(a,b)=>JSON.stringify({...a,revision:0,revs:{}})===JSON.stringify({...b,revision:0,revs:{}})});
 for(const c of cases)it(c.name,c.run);
});
