// Pages Function — proxies all /api/* requests to the bound Worker.
// Setup: Cloudflare Pages dashboard → Settings → Functions → Service Bindings
//   Name: API   |   Service: technopacalypse
export async function onRequest(context) {
  return context.env.API.fetch(context.request)
}
