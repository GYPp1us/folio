import { crc32 } from "node:zlib";

/** A bounded, uncompressed ZIP. Entry bytes are the original saved snapshot. */
export function snapshotZip(entries: Iterable<[string, Buffer]>) {
  const local: Buffer[] = [],
    central: Buffer[] = [];
  let offset = 0;
  for (const [name, bytes] of entries) {
    if (
      !name ||
      /[\\:\x00-\x1f]/.test(name) ||
      name.split("/").some((part) => !part || part === "." || part === "..")
    )
      throw new Error("快照包含无法安全导出的路径");
    const path = Buffer.from(name, "utf8");
    if (path.length > 65535) throw new Error("快照文件路径过长");
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); // ZIP version needed
    common.writeUInt16LE(0x800, 2); // UTF-8 filenames
    common.writeUInt16LE(33, 8); // January 1, 1980
    common.writeUInt32LE(crc32(bytes), 10);
    common.writeUInt32LE(bytes.length, 14);
    common.writeUInt32LE(bytes.length, 18);
    common.writeUInt16LE(path.length, 22);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    common.copy(header, 4);
    local.push(header, path, bytes);
    const item = Buffer.alloc(46);
    item.writeUInt32LE(0x02014b50);
    item.writeUInt16LE(20, 4);
    common.copy(item, 6);
    item.writeUInt32LE(offset, 42);
    central.push(item, path);
    offset += header.length + path.length + bytes.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}
