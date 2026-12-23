# Create a local self-signed identity entirely in memory. stdout is a private
# pipe to Electron. Nothing is installed into the Windows trust store.
$ErrorActionPreference = 'Stop'
$rsa=[Security.Cryptography.RSACng]::new(3072)
$req=[Security.Cryptography.X509Certificates.CertificateRequest]::new(
  "CN=nchat-console.local",$rsa,[Security.Cryptography.HashAlgorithmName]::SHA256,
  [Security.Cryptography.RSASignaturePadding]::Pkcs1)
$names=[Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
$names.AddDnsName("nchat-console.local")
$req.CertificateExtensions.Add($names.Build())
$req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false,$false,0,$true))
$uses=[Security.Cryptography.OidCollection]::new()
[void]$uses.Add([Security.Cryptography.Oid]::new("1.3.6.1.5.5.7.3.1"))
$req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($uses,$false))
$now=[DateTimeOffset]::UtcNow
$leaf=$req.CreateSelfSigned($now.AddDays(-1),$now.AddYears(5))
try{
  $pfx=$leaf.Export([Security.Cryptography.X509Certificates.X509ContentType]::Pfx,'')
  [Console]::Out.Write([Convert]::ToBase64String($pfx)+'.'+[Convert]::ToBase64String($leaf.RawData))
}finally{
  $leaf.Dispose()
  $rsa.Dispose()
}
