using System.Net.Http.Headers;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.RateLimiting;

var builder = WebApplication.CreateBuilder(args);
var keyPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
    "FamilyCaptions", "speechmatics.bin");
if (builder.Configuration.GetValue<bool>("save-key"))
{
    if (!OperatingSystem.IsWindows()) throw new PlatformNotSupportedException();
    var input = Encoding.UTF8.GetBytes(ReadSecret("Speechmatics API key").Trim());
    var encrypted = ProtectedData.Protect(input, null, DataProtectionScope.CurrentUser);
    Directory.CreateDirectory(Path.GetDirectoryName(keyPath)!);
    var temp = keyPath + Path.GetRandomFileName();
    File.WriteAllBytes(temp, encrypted);
    File.Move(temp, keyPath, overwrite: true);
    Console.WriteLine("API key saved for this Windows user.");
    return;
}
var interactive = builder.Configuration.GetValue<bool>("voice");
var apiKey = Environment.GetEnvironmentVariable("SPEECHMATICS_API_KEY");
if (interactive)
{
    apiKey = OperatingSystem.IsWindows() && File.Exists(keyPath)
        ? Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(keyPath), null, DataProtectionScope.CurrentUser))
        : ReadSecret("Speechmatics API key");
}
var password = interactive ? ReadSecret("Family password") : Environment.GetEnvironmentVariable("FAMILY_PASSWORD");

builder.Services.AddAuthentication("Family").AddCookie("Family", options =>
{
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Strict;
    options.ExpireTimeSpan = TimeSpan.FromHours(8);
    options.SlidingExpiration = false;
});
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = 429;
    options.AddFixedWindowLimiter("family", limit =>
    {
        limit.PermitLimit = 10;
        limit.Window = TimeSpan.FromMinutes(1);
    });
});
builder.Services.AddHttpClient("speech", client =>
{
    client.Timeout = TimeSpan.FromSeconds(8);
}).ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });

var app = builder.Build();
app.Use(async (context, next) =>
{
    if (!context.Request.IsHttps && !context.Request.Host.Host.Equals("localhost", StringComparison.OrdinalIgnoreCase)
        && context.Request.Host.Host != "127.0.0.1" && context.Request.Host.Host != "[::1]")
    {
        context.Response.StatusCode = 403;
        return;
    }
    context.Response.Headers.CacheControl = "no-store";
    context.Response.Headers["Referrer-Policy"] = "no-referrer";
    context.Response.Headers["Content-Security-Policy"] =
        "default-src 'self'; connect-src 'self' wss://global.rt.speechmatics.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
    await next();
});
app.UseDefaultFiles();
app.UseStaticFiles();
app.UseRouting();
app.UseRateLimiter();
app.UseAuthentication();

app.MapPost("/api/speech-token", async Task<IResult> (HttpContext context, IHttpClientFactory factory, CancellationToken cancel) =>
{
    var request = context.Request;
    if (request.Headers.Origin != $"{request.Scheme}://{request.Host}" || request.Headers["X-Captions"] != "1")
        return Results.StatusCode(403);
    if (string.IsNullOrWhiteSpace(apiKey) || string.IsNullOrWhiteSpace(password))
        return Results.StatusCode(503);

    if (context.User.Identity?.IsAuthenticated != true)
    {
        var supplied = Uri.UnescapeDataString(request.Headers["X-Family-Password"].ToString());
        if (!CryptographicOperations.FixedTimeEquals(Hash(supplied), Hash(password)))
            return Results.Unauthorized();
        await context.SignInAsync("Family", new ClaimsPrincipal(new ClaimsIdentity("Family")));
    }

    using var message = new HttpRequestMessage(HttpMethod.Post, "https://mp.speechmatics.com/v1/jwts?type=rt");
    message.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
    message.Content = JsonContent.Create(new { ttl = 60 });
    try
    {
        using var response = await factory.CreateClient("speech").SendAsync(message, cancel);
        if (response.IsSuccessStatusCode)
        {
            var json = await response.Content.ReadFromJsonAsync<JsonElement>(cancel);
            if (json.ValueKind == JsonValueKind.Object && json.TryGetProperty("key_value", out var token)
                && token.ValueKind == JsonValueKind.String && !string.IsNullOrEmpty(token.GetString()))
                return Results.Json(new { key_value = token.GetString() });
        }
    }
    catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or JsonException or NotSupportedException)
    {
        // Do not log upstream credentials or response bodies.
    }
    return Results.StatusCode(502);
}).RequireRateLimiting("family");

app.Run();

static string ReadSecret(string prompt)
{
    var value = new StringBuilder();
    Console.Write($"{prompt}: ");
    while (true)
    {
        var key = Console.ReadKey(intercept: true);
        if (key.Key == ConsoleKey.Enter)
        {
            Console.WriteLine();
            if (!string.IsNullOrWhiteSpace(value.ToString())) return value.ToString();
            Console.Write($"{prompt}: ");
        }
        else if (key.Key == ConsoleKey.Backspace && value.Length > 0)
        {
            value.Length--;
            Console.Write("\b \b");
        }
        else if (!char.IsControl(key.KeyChar))
        {
            value.Append(key.KeyChar);
            Console.Write('*');
        }
    }
}

static byte[] Hash(string value) => SHA256.HashData(Encoding.UTF8.GetBytes(value));
