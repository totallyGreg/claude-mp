# JSON Schema → Apple's `fm` dialect: fills the fields it requires. fm treats `title`
# as a type name (two objects with the same title become one type), so each nested
# object is titled by its path (Result, ResultItems, ...).
def cap: (.[:1] | ascii_upcase) + .[1:];
def fix($t): if type != "object" then .
  elif has("properties") then
    .type = "object" | .additionalProperties = false | .title = $t
    | .["x-order"] //= (.properties | keys_unsorted) | .required //= (.properties | keys_unsorted)
    | .properties |= with_entries(.key as $k | .value |= fix($t + ($k | cap)))
  elif has("items") then .items |= fix($t)
  else . end;
del(.["$schema"]) | fix("Result")
