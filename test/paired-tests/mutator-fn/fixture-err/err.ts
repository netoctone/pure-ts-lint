const oldObject = { f: 1 };
Object.assign(oldObject, { g: 2 });
Object.defineProperty(oldObject, 'h', { value: 3 });
Object.defineProperties(oldObject, { i: { value: 4 } });
Object.setPrototypeOf(oldObject, oldObject.__proto__);
