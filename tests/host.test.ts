import {it,expect} from 'vitest';
import {pageEngine} from '@da-editor/page-engine';
import {localHost} from '../apps/host';
import {edit,page} from './synthetic-fixtures';

function example() {
  const data = new Map<string,string>();
  const storage = {
    getItem: (key:string) => data.get(key) ?? null,
    setItem: (key:string, value:string) => { data.set(key,value); },
    removeItem: (key:string) => { data.delete(key); },
    clear: () => data.clear(), key: () => null, get length() { return data.size; }
  };
  const doc = page();
  const open = () => localHost(pageEngine,doc,storage);
  return {storage,open,tx:edit(doc)};
}

it('reopens a committed edit and rejects a stale retry',async () => {
  const {open,tx} = example();
  expect(await open().commit(tx)).toMatchObject({ok:true});
  const saved = await open().load();
  expect(JSON.stringify(saved)).toContain('Plants need light and water.');
  expect(await open().commit(tx)).toMatchObject({ok:false,reason:'stale'});
  expect(await open().load()).toEqual(saved);
});
it('refuses writes to another document',async () => {
  const {open,storage,tx} = example();
  expect(await open().commit({...tx,documentId:'other'})).toMatchObject({ok:false,reason:'forbidden'});
  expect(storage.length).toBe(0);
});
it('reports a rejected storage write and leaves the initial revision intact',async () => {
  const {open,storage,tx} = example();
  storage.setItem = () => {throw Error('out of space');};
  await expect(open().commit(tx)).rejects.toThrow('out of space');
  expect(pageEngine.revision(await open().load())).toEqual(tx.baseRevision);
});
