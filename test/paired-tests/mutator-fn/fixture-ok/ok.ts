const oldObject = { f: 1 };
const newObject = { ...oldObject, g: 2 };

Object.freeze(oldObject);
Object.preventExtensions(oldObject);
Object.seal(oldObject);
