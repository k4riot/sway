// Organisation policy (policy.json, set by an admin): which providers and models may be used.

/** Whether a "provider/model" key is allowed by the policy. */
export function policyAllows(policy, key) {
  if (!policy || !key) return true;
  const k = String(key);
  const provider = k.split('/')[0];
  if (Array.isArray(policy.allowedProviders) && policy.allowedProviders.length && !policy.allowedProviders.includes(provider)) return false;
  if (Array.isArray(policy.allowedModels) && policy.allowedModels.length && !policy.allowedModels.includes(k)) return false;
  if (Array.isArray(policy.blockedModels) && policy.blockedModels.includes(k)) return false;
  if (Array.isArray(policy.blockedProviders) && policy.blockedProviders.includes(provider)) return false;
  return true;
}
