const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'walangx-studio-release-guard' }

async function githubJson(url, token, fetchImpl = fetch) {
  const response = await fetchImpl(url, { headers: { ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(20_000) })
  if (!response.ok) throw new Error(`GitHub API ${response.status}`)
  return await response.json()
}

/** Return the commit behind either a lightweight or annotated tag. */
export async function taggedCommit(repo, tag, fetchImpl = fetch, token = process.env.GITHUB_TOKEN) {
  const ref = await githubJson(`https://api.github.com/repos/${repo}/git/ref/tags/${encodeURIComponent(tag)}`, token, fetchImpl)
  let sha = ref.object?.sha
  let type = ref.object?.type
  if (type === 'tag') {
    if (typeof ref.object.url !== 'string' || !ref.object.url.startsWith(`https://api.github.com/repos/${repo}/git/tags/`)) {
      throw new Error('发布标签对象地址无效')
    }
    const object = await githubJson(ref.object.url, token, fetchImpl)
    sha = object.object?.sha
    type = object.object?.type
  }
  if (type !== 'commit' || typeof sha !== 'string' || !/^[a-f0-9]{40,64}$/.test(sha)) throw new Error('标签未指向提交')
  return sha
}
