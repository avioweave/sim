// Rolling stock for the network train, from the AvioWeave Railroad library (web/vendor/avioweave-railroad): the
// generic 6-axle wide-cab road diesel and a mixed freight consist typical of the line through Front Royal (coal and
// other bulk, merchandise, some intermodal). Cars of one type share their paint; numbers, weathering and graffiti
// come from each car's seed. Paint and marks are made up (WCVR = fictional "Warren County Valley Railway").
import { createLocomotive, createCar } from '../../vendor/avioweave-railroad/src/index.js';

export function makeLoco(number = 4417, colors = { body: 0x2d3f57, stripe: 0xf2a623 }) {
  return createLocomotive({ model: 'road-6', number, paint: [colors.body, colors.stripe], seed: number });
}

export function makeCar(kind, i) {
  return createCar(kind, { seed: 1000 + i * 37, number: 100200 + i * 37 });
}

export function makeConsist(nCars = 16, nLocos = 2) {
  const order = ['hopper', 'hopper', 'box', 'covered', 'tank', 'hopper', 'gondola', 'box', 'centerbeam', 'covered', 'tank', 'intermodal', 'hopper', 'box', 'gondola', 'covered'];
  const cars = [];
  for (let i = 0; i < nLocos; i++) cars.push(makeLoco(4417 + i * 11));
  for (let i = 0; i < nCars; i++) cars.push(makeCar(order[i % order.length], i));
  return cars;
}
