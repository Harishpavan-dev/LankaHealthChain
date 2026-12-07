<#ftl output_format="HTML" auto_esc=true>
<#macro content>
  <#if (properties.showDemoUsernames!"false") == "true">
    <#assign demoPassword = properties.publicDemoPassword!"">
    <#assign publicDemo = (properties.demoConsentMode!"") == "local-demo"
      && (properties.demoResearchMode!"") == "synthetic-demo" && demoPassword?matches("[A-Za-z0-9._!~-]{12,64}")>
    <#assign demoUsers = {"patient": "Patient", "doctor": "Doctor", "admin": "Network Admin", "hospital": "Hospital Admin", "auditor": "Security Auditor", "researcher": "Researcher"}>
    <details class="lhc-demo-accounts"<#if publicDemo> open data-lhc-public-demo</#if>>
      <summary>Demo login details</summary>
      <#if !publicDemo><p>Use the password issued for this deployment with the username for your portal.</p></#if>
      <table aria-label="Demo login details">
        <thead><tr><th scope="col">Role</th><th scope="col">Username</th><#if publicDemo><th scope="col">Password</th></#if></tr></thead>
        <tbody>
          <#list demoUsers as username, role>
            <tr><th scope="row">${role}</th><td><code>${username}</code></td><#if publicDemo><td><code>${demoPassword}</code></td></#if></tr>
          </#list>
        </tbody>
      </table>
    </details>
    <#if publicDemo><script src="${url.resourcesPath}/js/demo-accounts.js" defer></script></#if>
  </#if>
</#macro>
