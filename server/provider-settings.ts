// Scope stored credentials to the complete configured API base, including tenant paths.
export function endpoint(value: string) {
  if (!value) return "";
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Object.assign(
      new Error("接口需使用 HTTP(S) 地址，且不能含用户信息、查询参数或片段。"),
      { statusCode: 400 },
    );
  return url.href.replace(/\/+$/, "");
}
export function endpointKey(
  proposed: string,
  previous: string,
  supplied: string | undefined,
  saved: string,
) {
  return (
    supplied ||
    (proposed && endpoint(proposed) === endpoint(previous) ? saved : "")
  );
}
