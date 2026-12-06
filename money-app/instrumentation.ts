import { type Instrumentation } from "next";

// Every uncaught server error gets one structured log line in the Vercel
// function logs. Production strips error messages from the browser (it only
// shows a digest), so this is the only place the real message, stack, and
// route are recorded — grep the digest from the error screen to find it.
export const onRequestError: Instrumentation.onRequestError = (
  err,
  request,
  context,
) => {
  const e = err as { digest?: string; message?: string; stack?: string };
  console.error(
    `[server-error] digest=${e.digest} route=${context.routePath} ` +
      `type=${context.routeType} path=${request.path} :: ${e.message}`,
    e.stack,
  );
};
