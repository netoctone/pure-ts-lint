// data structure to quickly find directory tree subroots (special dirs),
// a dir is subroot if it has a file listed in `subrootIndicatorFiles` - an argument passed to `genSubrootDirsTree()` function,
// `subrootIndicatorFiles` is a list of absolute paths to package.json files or to tsconfig.json files
export interface SubrootDirsTree {
  subrootDir?: string; // absolute path - only present for subroot dirs
  nodes: { [folder: string]: SubrootDirsTree };
}

const getPathParts = (file: string): { parts: string[]; baseName: string } => {
  // ptsl-disable-fn mutator-fn
  const parts = file.split('/');
  const baseName = parts.pop()!; // `!` because .split('/') always produces non-empty array
  if (parts[0] === '') {
    parts.shift();
  }
  return { parts, baseName };
};

// subrootIndicatorFiles - list of package.json files absolute paths or tsconfig.json files absolute paths
export const genSubrootDirsTree = (subrootIndicatorFiles: string[]): SubrootDirsTree => {
  // ptsl-disable-fn immutable
  const dirsTree: SubrootDirsTree = { nodes: {} };
  for (const subrootIndicatorFile of subrootIndicatorFiles) {
    const { parts, baseName } = getPathParts(subrootIndicatorFile);
    let node = dirsTree;
    for (const part of parts) {
      node = node.nodes[part] ||= { nodes: {} };
    }
    node.subrootDir = subrootIndicatorFile.substring(
      0,
      subrootIndicatorFile.length - baseName.length - 1
    );
  }
  return dirsTree;
};

export const findClosestSubrootDir = (tsFile: string, dirsTree: SubrootDirsTree): string => {
  // ptsl-disable-fn immutable
  const { parts } = getPathParts(tsFile);
  let subrootDir = dirsTree.subrootDir || '';
  let node = dirsTree;
  for (const part of parts) {
    const nextNode = node.nodes[part];
    if (!nextNode) {
      break;
    }
    node = nextNode;
    if (node.subrootDir) {
      subrootDir = node.subrootDir;
    }
  }
  return subrootDir;
};
