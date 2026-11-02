import { selfCheck, doors, findPath, pathLength } from './src/nav.js';
import { buildings } from './src/data.js';
console.log(selfCheck());
const f = (n) => buildings.find((b) => b.name === n);
const p = findPath(doors[f('Reitoria UFSM').id].node, doors[f('Centro de Tecnologia').id].node);
console.log('Reitoria->CT m:', Math.round(pathLength(p)));
