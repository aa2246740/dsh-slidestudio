using System.Text.Json;
using DocumentFormat.OpenXml;
using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Validation;

// 基于微软官方 DocumentFormat.OpenXml 的 ECMA-376 / Office 严格 Schema 校验器。
// 用法：OoxmlValidator [--version Office2019|Microsoft365] <file1.pptx> [file2.pptx ...]
var version = FileFormatVersions.Microsoft365;
var files = new List<string>();
for (var i = 0; i < args.Length; i++)
{
    if (args[i] == "--version" && i + 1 < args.Length)
    {
        var raw = args[++i];
        version = raw.Equals("Office2019", StringComparison.OrdinalIgnoreCase)
            ? FileFormatVersions.Office2019
            : raw.Equals("Office2016", StringComparison.OrdinalIgnoreCase)
                ? FileFormatVersions.Office2016
                : FileFormatVersions.Microsoft365;
    }
    else
    {
        files.Add(args[i]);
    }
}

if (files.Count == 0)
{
    Console.Error.WriteLine("Usage: OoxmlValidator [--version Office2016|Office2019|Microsoft365] <file.pptx>...");
    return 2;
}

var validator = new OpenXmlValidator(version);
var results = new List<object>();
var totalErrors = 0;

foreach (var file in files)
{
    if (!File.Exists(file))
    {
        totalErrors++;
        results.Add(new { file, ok = false, errorCount = 1, errors = new[] { new { id = "FILE_NOT_FOUND", errorType = "Package", part = "", path = "", description = $"File not found: {file}" } } });
        continue;
    }
    try
    {
        using var doc = PresentationDocument.Open(file, false);
        var errors = validator.Validate(doc)
            .Select(e => new
            {
                id = e.Id,
                errorType = e.ErrorType.ToString(),
                part = e.Part?.Uri?.ToString() ?? "",
                path = e.Path?.XPath ?? "",
                description = e.Description,
            })
            .ToList();
        totalErrors += errors.Count;
        results.Add(new { file, ok = errors.Count == 0, errorCount = errors.Count, errors });
    }
    catch (Exception ex)
    {
        totalErrors++;
        results.Add(new { file, ok = false, errorCount = 1, errors = new[] { new { id = "PACKAGE_OPEN_ERROR", errorType = "Package", part = "", path = "", description = ex.Message } } });
    }
}

var payload = new { version = version.ToString(), ok = totalErrors == 0, totalErrors, results };
Console.WriteLine(JsonSerializer.Serialize(payload, new JsonSerializerOptions { WriteIndented = true }));
return totalErrors == 0 ? 0 : 1;
