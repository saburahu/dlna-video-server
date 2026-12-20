// Exercise pre-rc.6 cache creation, recovery and maintenance without enabling
// a full recording scan in the server.
import {createPcrBackground as create} from '../src/pcr-background.js';
import {buildPcrIndex} from '../src/pcr-index.js';
export const createPcrBackground:typeof create=(data,folders,trace,deps)=>
 create(data,folders,trace,{...deps,legacyIndex:buildPcrIndex});
