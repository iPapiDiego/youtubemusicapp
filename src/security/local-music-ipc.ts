import {
  LOCAL_CHOOSE,
  LOCAL_REMOVE,
  LOCAL_SCAN,
  LOCAL_PAGE,
  LOCAL_STATE,
  LOCAL_LISTS,
} from '../plugins/local-music/channels';

const idPattern = /^[A-Za-z0-9_-]{16,64}$/;

/** Reject extraneous arguments and fields before dispatching to a handler. */
export function validLocalMusicInvoke(
  channel: string,
  args: unknown[],
): boolean {
  if (
    channel === LOCAL_CHOOSE ||
    channel === LOCAL_SCAN ||
    channel === LOCAL_STATE ||
    channel === LOCAL_LISTS
  )
    return args.length === 0;
  if (channel === LOCAL_REMOVE)
    return (
      args.length === 1 &&
      typeof args[0] === 'string' &&
      idPattern.test(args[0])
    );
  if (channel !== LOCAL_PAGE) return true;
  if (args.length === 0 || (args.length === 1 && args[0] === undefined))
    return true;
  if (
    args.length !== 1 ||
    !args[0] ||
    typeof args[0] !== 'object' ||
    Array.isArray(args[0])
  )
    return false;
  const query = args[0] as Record<string, unknown>;
  if (
    Object.keys(query).some(
      (key) => !['offset', 'limit', 'search', 'order', 'list'].includes(key),
    )
  )
    return false;
  return (
    (query.list === undefined ||
      (typeof query.list === 'string' && idPattern.test(query.list))) &&
    (query.offset === undefined ||
      (Number.isSafeInteger(query.offset) &&
        (query.offset as number) >= 0 &&
        (query.offset as number) <= 1_000_000)) &&
    (query.limit === undefined ||
      (Number.isSafeInteger(query.limit) &&
        (query.limit as number) >= 1 &&
        (query.limit as number) <= 200)) &&
    (query.search === undefined ||
      (typeof query.search === 'string' && query.search.length <= 200)) &&
    (query.order === undefined ||
      ['title', 'artist', 'album'].includes(query.order as string))
  );
}
