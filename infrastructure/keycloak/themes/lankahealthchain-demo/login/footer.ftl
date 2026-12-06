<#macro content>
  <#assign demoPasswords = {}>
  <#include "local-demo/passwords.ftl" ignore_missing=true>
  <details class="lhc-demo-accounts">
    <summary>Demo login details</summary>
    <#assign demoUsers = {"patient": "Patient", "doctor": "Doctor", "admin": "Network Admin", "hospital": "Hospital Admin", "auditor": "Security Auditor", "researcher": "Researcher"}>
    <table aria-label="Local demo login details">
      <thead><tr><th scope="col">Role</th><th scope="col">Username</th><#if demoPasswords?has_content><th scope="col">Password</th></#if></tr></thead>
      <tbody>
        <#list demoUsers as username, role>
          <tr><th scope="row">${role}</th><td><code>${username}</code></td><#if demoPasswords?has_content><td><code>${demoPasswords[username]}</code></td></#if></tr>
        </#list>
      </tbody>
    </table>
    <#if !demoPasswords?has_content><p>Use the password from your private local setup.</p></#if>
  </details>
</#macro>
