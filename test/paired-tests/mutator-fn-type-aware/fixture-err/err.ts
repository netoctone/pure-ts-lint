process.argv.sort();
Array(10).fill(0);
// prettier-ignore
([].slice(0)).sort();
const b = ['1'];
b.sort();

const fn = () => {
  // ptsl-disable-fn immutable
  let c;
  (c = [...b]).sort();
  (c = [...b].sort()).sort();
};

const obj = { fieldName: [] };
obj['fieldName'].sort();

const fieldName = 'fieldName';
obj[fieldName].sort();

enum Fields {
  Field1 = 'fieldName'
}
obj[Fields.Field1].sort();

const enumVal = Fields.Field1;
obj[enumVal].sort();

/(group)/.exec('group')?.[0].split('o').sort();
