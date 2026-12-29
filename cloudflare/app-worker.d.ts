declare const worker: {
  fetch(
    request: Request,
    env: { ASSETS: { fetch(request: Request): Promise<Response> }; SUPABASE_URL: string },
  ): Promise<Response>;
};
export default worker;
