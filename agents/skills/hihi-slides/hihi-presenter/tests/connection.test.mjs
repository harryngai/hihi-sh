// ---
// name: connection.test.mjs
// description: Script connection.test.mjs for hihi-slides.
// version: "1.0.0"
// updated: "2026.12.30"
// ---
import test from 'node:test';
import assert from 'node:assert/strict';
import { connectionProfile, outputProfile, acceptsMessageOrigin } from '../app/connection.mjs';
test('file URL origin is not used as an exact messaging target',()=>{const p=connectionProfile('null','file://','file:');assert.equal(p.target,'*');assert.ok(acceptsMessageOrigin(p,'null'));});
test('local file serialization accepts only null or file://',()=>{const p=connectionProfile('null','file://','file:');assert.ok(acceptsMessageOrigin(p,'file://'));for(const o of ['https://evil.example','file://evil.example','','*'])assert.equal(acceptsMessageOrigin(p,o),false);});
test('global origin wins over about:blank URL origin',()=>assert.equal(connectionProfile('https://example.test','null','about:').target,'https://example.test'));
test('sandboxed HTTP with an opaque global origin stays opaque',()=>assert.equal(connectionProfile('null','https://example.test','https:').target,'*'));
test('HTTP origin is kept exact',()=>{const p=connectionProfile('http://127.0.0.1:8000','http://127.0.0.1:8000','http:');assert.equal(p.target,'http://127.0.0.1:8000');assert.ok(!acceptsMessageOrigin(p,'null'));assert.ok(!acceptsMessageOrigin(p,'http://127.0.0.1:8001'));});
test('missing Window.origin falls back only for ordinary HTTP URLs',()=>assert.equal(connectionProfile(undefined,'http://localhost:8000','http:').origin,'http://localhost:8000'));
test('missing Window.origin on file falls back to local safe family',()=>assert.equal(connectionProfile(undefined,'file://','file:').target,'*'));
test('missing Window.origin on about:blank is opaque',()=>assert.equal(connectionProfile(undefined,'null','about:').origin,'null'));
test('opaque Blob output inherits local family, not HTTP trust',()=>{const p=outputProfile('blob:null/uuid',connectionProfile('null','file://','file:'));assert.equal(p.target,'*');assert.ok(acceptsMessageOrigin(p,'null'));assert.ok(!acceptsMessageOrigin(p,'https://example.test'));});
test('HTTP Blob output keeps its exact origin',()=>assert.equal(outputProfile('blob:http://127.0.0.1:8000/id',connectionProfile('http://127.0.0.1:8000','http://127.0.0.1:8000','http:')).target,'http://127.0.0.1:8000'));
test('arbitrary page URL cannot masquerade as output',()=>assert.throws(()=>outputProfile('https://example.test',{})));
test('malformed profile or origin is not an authorization bypass',()=>{for(const x of [null,{}, {accepted:[]}])assert.equal(acceptsMessageOrigin(x,'null'),false);assert.equal(acceptsMessageOrigin({accepted:['null']},null),false)});
