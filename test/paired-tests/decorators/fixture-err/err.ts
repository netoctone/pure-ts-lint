@classDecorator({ expr: (val) => (val += 1) })
export class Class {
  @methodDecorator({ expr: (val) => val++ })
  method(): void {}

  @propertyDecorator((val) => val--)
  readonly property: undefined;
}

function classDecorator(config) {
  return function decorator() {};
}

function methodDecorator(config) {
  return function decorator() {};
}

function propertyDecorator(configExpr) {
  return function decorator() {};
}
